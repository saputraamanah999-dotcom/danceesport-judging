"use client";

import { useMemo, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { createRound, updateRound, setRoundStatus, deleteRound, resetRound, performElimination, rollbackElimination, setActiveRound, openRoundLive, setEventAutomation } from "@/lib/operatorActions";
import { evaluateElimination, type TieResolution } from "@/lib/elimination";
import { suggestQuota } from "@/lib/scoring";
import { friendlyError } from "@/lib/errors";
import { ROUND_TYPES } from "@/lib/types";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import type { RoundDoc, RoundType, WithId } from "@/lib/types";

export default function RoundsTab({ actor }: { actor: string }) {
  const { eventId, categories, participants, judges, votes, rounds, event, activeCategory, activeRound, refreshAll } = useEventData();
  const modal = useModal();
  const toast = useToast();

  const [newType, setNewType] = useState<RoundType>("Penyisihan");
  const [newQuota, setNewQuota] = useState<number>(0);
  const activeCount = participants.filter((p) => p.status === "active").length;

  const doCreateRound = async () => {
    if (!activeCategory) return toast("warn", "Aktifkan kategori dulu di tab Kategori");
    try {
      const q = newQuota > 0 ? newQuota : suggestQuota(newType, activeCount);
      await createRound(actor, eventId, activeCategory.id, newType, q, activeCount);
      setNewQuota(0);
      toast("success", `Ronde ${newType} dibuat (kuota ${q})`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doOpen = async (r: WithId<RoundDoc>) => {
    const ok = await modal.confirm({
      title: `Buka ronde ${r.index} (${r.type})?`,
      message: "Tablet juri langsung ikut pindah dan bisa mulai memilih. Semua sesi juri yang menunggu ikut dikonfirmasi otomatis.",
      confirmLabel: "Buka Ronde",
    });
    if (!ok) return;
    await openRoundLive(actor, eventId, activeCategory!.id, r.id, `${r.index} ${r.type}`);
    toast("success", "Ronde GO-LIVE — semua tablet juri langsung aktif tanpa refresh");
  };

  const doClose = async (r: WithId<RoundDoc>) => {
    const ok = await modal.confirm({ title: `Tutup ronde ${r.index}?`, message: "Juri tidak bisa menulis lagi. Lanjutkan dengan eliminasi setelah ini.", confirmLabel: "Tutup" });
    if (!ok) return;
    await setRoundStatus(actor, eventId, activeCategory!.id, r.id, "closed", `${r.index} ${r.type}`);
    toast("success", "Ronde ditutup");
  };

  const doQuota = async (r: WithId<RoundDoc>) => {
    const v = await modal.prompt({ title: `Kuota ronde ${r.index}`, message: "Jumlah peserta yang lolos ke ronde berikutnya.", initial: String(r.quota) });
    if (!v) return;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 1) return toast("error", "Kuota tidak valid");
    await updateRound(actor, eventId, activeCategory!.id, r.id, { quota: n });
    toast("success", `Kuota diganti: ${n}`);
  };

  const doDeleteRound = async (r: WithId<RoundDoc>) => {
    const ok = await modal.confirm({ title: `Hapus ronde ${r.index}?`, message: "Ditolak bila ronde sudah berisi suara/draft (gunakan Reset Ronde dulu).", danger: true, confirmLabel: "Hapus" });
    if (!ok) return;
    try {
      await deleteRound(actor, eventId, activeCategory!.id, r.id, `${r.index} ${r.type}`);
      toast("success", "Ronde dihapus");
      void refreshAll();
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doResetRound = async (r: WithId<RoundDoc>) => {
    const ok = await modal.confirm({
      title: `RESET ronde ${r.index} (${r.type})?`,
      message: "SEMUA draft & suara juri pada ronde ini dihapus permanen dan status kembali 'pending'. Juri memilih ulang dari nol. Ronde lain tidak terpengaruh.",
      danger: true,
      confirmLabel: "Reset Ronde",
    });
    if (!ok) return;
    try {
      const res = await resetRound(actor, eventId, activeCategory!.id, r.id, `${r.index} ${r.type}`);
      toast("success", `Ronde direset (${res.votes} suara + ${res.drafts} draft dihapus)`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  // V3.3: saklar otomatisasi (gugur otomatis / lanjutkan otomatis / resolusi seri)
  const doAutomation = async (patch: Parameters<typeof setEventAutomation>[2]) => {
    try {
      await setEventAutomation(actor, eventId, patch);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  return (
    <div className="space-y-4">
      {/* V3.3: OTOMATISASI RONDE — gugur otomatis & lanjutkan otomatis */}
      <AutomationCard
        actor={actor}
        eventId={eventId}
        autoEliminate={event?.autoEliminate === true}
        autoAdvance={event?.autoAdvance === true}
        autoTieResolution={event?.autoTieResolution ?? "all"}
        onToggle={doAutomation}
      />

      {/* Kontrol kategori aktif */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Kategori Aktif</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveRound(actor, eventId, c.id, null).then(() => toast("success", `${c.name} diaktifkan`))}
              className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                c.id === event?.activeCategoryId
                  ? "bg-brand-600 text-white shadow"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {c.name}
            </button>
          ))}
          {categories.length === 0 && <p className="text-sm text-slate-500">Belum ada kategori — buat di tab Kategori.</p>}
        </div>
        {activeCategory && (
          <p className="mt-2 text-xs text-slate-500">Dansa: {activeCategory.dances.join(", ")} · Peserta aktif: {activeCount}</p>
        )}
      </section>

      {/* Buat ronde */}
      {activeCategory && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <h2 className="text-base font-extrabold text-slate-900">Buat Ronde Baru</h2>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Jenis ronde</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as RoundType)}
                className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold outline-none focus:border-brand-600"
              >
                {ROUND_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="w-32">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Kuota</label>
              <input
                value={newQuota || ""}
                onChange={(e) => setNewQuota(parseInt(e.target.value.replace(/\D/g, "") || "0", 10))}
                placeholder={String(suggestQuota(newType, activeCount))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold outline-none focus:border-brand-600"
              />
            </div>
            <button onClick={doCreateRound} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
              Buat Ronde
            </button>
            <p className="text-xs text-slate-500">
              Kuota kosong = otomatis ({suggestQuota(newType, activeCount)} dari {activeCount} peserta). Final otomatis 6 besar.
            </p>
          </div>
        </section>
      )}

      {/* Daftar ronde */}
      <section className="space-y-3">
        {rounds.map((r) => {
          const isActive = r.id === activeRound?.id;
          const isClosed = r.status === "closed" && isActive;
          // Status penilaian juri untuk ronde ini (spesifikasi V2 bagian G)
          const activeJudges = judges.filter((j) => j.active && !(Array.isArray(j.allowedCategories) && j.allowedCategories.length > 0 && !j.allowedCategories.includes(activeCategory?.id ?? "")));
          const expected = Math.max(1, activeJudges.length) * (activeCategory?.dances.length ?? 1);
          const received = votes.length;
          const lockedCount = votes.filter((v) => v.locked).length;
          const chip =
            r.status === "pending"
              ? { text: "Belum dimulai", cls: "bg-slate-100 text-slate-500" }
              : r.status === "open"
                ? received === 0
                  ? { text: "Menunggu juri", cls: "bg-amber-50 text-amber-700" }
                  : received < expected
                    ? { text: `Sebagian juri (${received}/${expected})`, cls: "bg-blue-50 text-blue-700" }
                    : { text: `Semua juri kirim (${received}/${expected})`, cls: "bg-emerald-50 text-emerald-700" }
                : r.status === "closed"
                  ? { text: "Ditutup — siap diproses", cls: "bg-rose-50 text-rose-700" }
                  : { text: "Selesai (finalized)", cls: "bg-emerald-100 text-emerald-800" };
          return (
            <div key={r.id} className={`rounded-2xl border bg-white p-4 shadow-card ${isActive ? "border-brand-300 ring-2 ring-brand-100" : "border-slate-200"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-sm font-extrabold text-slate-600">{r.index}</span>
                  <div>
                    <div className="text-sm font-extrabold text-slate-900">{r.type} {isActive && <span className="ml-1 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-extrabold text-brand-700">AKTIF</span>}</div>
                    <div className="text-xs text-slate-500">
                      Kuota {r.quota} · Status: <b>{r.status}</b> · Versi {r.version}{" "}
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${chip.cls}`}>{chip.text}</span>
                      {lockedCount > 0 && <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-500">{lockedCount} terkunci</span>}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {r.status === "pending" && (
                    <button onClick={() => doOpen(r)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700">Buka</button>
                  )}
                  {r.status === "open" && (
                    <button onClick={() => doClose(r)} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-amber-600">Tutup</button>
                  )}
                  {r.status === "closed" && (
                    <button onClick={() => doOpen(r)} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">Buka Ulang</button>
                  )}
                  <button onClick={() => doQuota(r)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Kuota</button>
                  {!isActive && r.status !== "finalized" && (
                    <button onClick={() => openRoundLive(actor, eventId, activeCategory!.id, r.id, `${r.index} ${r.type}`).then(() => toast("success", "Ronde GO-LIVE — juri langsung aktif")).catch((e) => toast("error", e.message))} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Buka & Aktifkan</button>
                  )}
                  <button onClick={() => doResetRound(r)} className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">Reset</button>
                  <button onClick={() => doDeleteRound(r)} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100">Hapus</button>
                </div>
              </div>
              {r.status === "finalized" && (
                <div className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  Finalisasi: {r.advancedBibs.length} lolos ({r.advancedBibs.join(", ") || "-"}), {r.eliminatedBibs.length} gugur ({r.eliminatedBibs.join(", ") || "-"})
                </div>
              )}
              {isClosed && <EliminationPanel actor={actor} round={r} />}
            </div>
          );
        })}
        {rounds.length === 0 && activeCategory && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Belum ada ronde pada kategori ini. Buat ronde Penyisihan di atas.
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// V3.3: Kartu OTOMATISASI RONDE — dua saklar besar yang wajib terlihat operator
// ---------------------------------------------------------------------------

function AutomationCard({
  actor,
  eventId,
  autoEliminate,
  autoAdvance,
  autoTieResolution,
  onToggle,
}: {
  actor: string;
  eventId: string;
  autoEliminate: boolean;
  autoAdvance: boolean;
  autoTieResolution: "all" | "eliminate";
  onToggle: (patch: { autoEliminate?: boolean; autoAdvance?: boolean; autoTieResolution?: "all" | "eliminate" }) => void;
}) {
  const anyOn = autoEliminate || autoAdvance;
  return (
    <section className={`rounded-2xl border bg-white p-5 shadow-card ${anyOn ? "border-emerald-300 ring-2 ring-emerald-100" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-slate-900">⚙️ Otomatisasi Ronde</h2>
        <span className={`rounded-full px-3 py-1 text-[11px] font-extrabold ${anyOn ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"}`}>
          {anyOn ? "AKTIF — sistem berjalan sendiri" : "MATI — proses manual"}
        </span>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {/* Saklar 1: GUGUR OTOMATIS */}
        <button
          onClick={() => onToggle({ autoEliminate: !autoEliminate })}
          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${autoEliminate ? "border-emerald-400 bg-emerald-50" : "border-slate-300 bg-white hover:bg-slate-50"}`}
        >
          <span
            className={`mt-0.5 flex h-6 w-11 flex-none items-center rounded-full p-0.5 transition ${autoEliminate ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"}`}
          >
            <span className={`h-5 w-5 rounded-full bg-white shadow ${autoEliminate ? "bg-emerald-600" : ""}`} />
          </span>
          <span>
            <span className={`block text-sm font-extrabold ${autoEliminate ? "text-emerald-800" : "text-slate-700"}`}>
              Gugur Otomatis {autoEliminate ? "— ON" : "— OFF"}
            </span>
            <span className="mt-0.5 block text-xs font-semibold leading-relaxed text-slate-600">
              Saat ronde ditutup &amp; semua suara lengkap, peserta di bawah kuota — termasuk yang tidak dapat tanda/nilai sama sekali — langsung ditandai <b>GUGUR</b> otomatis, tanpa klik Eksekusi Eliminasi.
            </span>
          </span>
        </button>
        {/* Saklar 2: LANJUTKAN OTOMATIS */}
        <button
          onClick={() => onToggle({ autoAdvance: !autoAdvance })}
          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${autoAdvance ? "border-emerald-400 bg-emerald-50" : "border-slate-300 bg-white hover:bg-slate-50"}`}
        >
          <span
            className={`mt-0.5 flex h-6 w-11 flex-none items-center rounded-full p-0.5 transition ${autoAdvance ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"}`}
          >
            <span className={`h-5 w-5 rounded-full bg-white shadow ${autoAdvance ? "bg-emerald-600" : ""}`} />
          </span>
          <span>
            <span className={`block text-sm font-extrabold ${autoAdvance ? "text-emerald-800" : "text-slate-700"}`}>
              Lanjutkan Otomatis {autoAdvance ? "— ON" : "— OFF"}
            </span>
            <span className="mt-0.5 block text-xs font-semibold leading-relaxed text-slate-600">
              Begitu <b>semua juri selesai mengirim</b>, ronde langsung ditutup, diolah, ronde berikutnya dibuat &amp; GO-LIVE sendiri — semua tablet juri otomatis pindah ke Perempat Final/Semi Final dst. tanpa refresh.
            </span>
          </span>
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold uppercase text-slate-500">Resolusi seri otomatis (garis kuota):</label>
        <select
          value={autoTieResolution}
          onChange={(e) => onToggle({ autoTieResolution: e.target.value as "all" | "eliminate" })}
          disabled={!autoEliminate && !autoAdvance}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold outline-none focus:border-brand-600 disabled:opacity-50"
        >
          <option value="all">Loloskan semua yang seri (aman)</option>
          <option value="eliminate">Gugurkan semua yang seri</option>
        </select>
        <span className="text-[11px] font-semibold text-slate-400">
          Otomatisasi berjalan di perangkat operator selama halaman ini terbuka. Ronde Final otomatis menjadi finalisasi hasil.
        </span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Panel eliminasi (gerbang tiga lapis: checklist UI -> transaksi -> rules)
// ---------------------------------------------------------------------------

function EliminationPanel({ actor, round }: { actor: string; round: WithId<RoundDoc> }) {
  const { eventId, activeCategory, participants, judges, votes, refreshAll } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [resolution, setResolution] = useState<TieResolution>("auto");
  const [manual, setManual] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const dances = activeCategory?.dances ?? [];
  const ev = useMemo(
    () =>
      evaluateElimination({
        round: { id: round.id, type: round.type, status: round.status, quota: round.quota },
        dances,
        judges: judges.map((j) => ({ id: j.id, name: j.name, active: j.active })),
        participants: participants.map((p) => ({ bib: p.bib, name: p.name, status: p.status })),
        votes,
        resolution,
        manualAdvancing: [...manual],
      }),
    [round, dances, judges, participants, votes, resolution, manual]
  );

  const participantName = (bib: string) => participants.find((p) => p.bib === bib)?.name ?? bib;

  const doExecute = async () => {
    const ok = await modal.confirm(
      ev.isFinal
        ? {
            title: "Finalisasi babak Final?",
            message: "TIDAK ada yang gugur di Final — semua finalis tetap aktif.\nPeringkat juara dihitung otomatis (Rule 10/11) di tab Hasil & Rekap.\n\nLanjutkan?",
            confirmLabel: "Finalisasi",
          }
        : {
            title: "Eksekusi eliminasi?",
            message: `Lolos: ${ev.advancingPreview?.length ?? 0} peserta.\nGugur: ${ev.eliminatingPreview?.length ?? 0} peserta (status diganti, TIDAK dihapus).\n\nLanjutkan?`,
            confirmLabel: "Eksekusi",
          },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await performElimination(actor, eventId, activeCategory!.id, {
        dances,
        judges: judges.map((j) => ({ id: j.id, name: j.name, active: j.active })),
        participants: participants.map((p) => ({ bib: p.bib, name: p.name, status: p.status })),
        votes,
        round: { id: round.id, type: round.type, status: round.status, quota: round.quota, index: round.index },
      }, resolution, [...manual]);
      toast("success", ev.isFinal
        ? "Final selesai — tidak ada yang gugur. Lihat peringkat juara di tab Hasil & Rekap."
        : `Eliminasi selesai: ${res.advanced.length} lolos, ${res.eliminated.length} gugur${res.nextRoundId ? " — ronde berikutnya dibuat" : ""}`);
      void refreshAll();
      setChecked(false);
      setManual(new Set());
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doRollback = async () => {
    const ok = await modal.confirm({
      title: "Rollback eliminasi?",
      message: "Peserta yang gugur dikembalikan aktif, ronde kembali 'closed'. Ditolak bila ronde berikutnya sudah berisi suara.",
      danger: true,
      confirmLabel: "Rollback",
    });
    if (!ok) return;
    try {
      await rollbackElimination(actor, eventId, activeCategory!.id, round.id, `${round.index} ${round.type}`);
      toast("success", "Rollback berhasil");
      void refreshAll();
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="text-sm font-extrabold text-slate-800">Gerbang Eliminasi {ev.isFinal && "(Final — tanpa ronde berikutnya)"}</h3>
      <ul className="mt-2 space-y-1.5">
        {ev.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-sm">
            <span className={`mt-0.5 grid h-4 w-4 flex-none place-items-center rounded-full text-[10px] font-black text-white ${c.ok ? "bg-emerald-500" : "bg-red-500"}`}>
              {c.ok ? "✓" : "!"}
            </span>
            <div>
              <span className={c.ok ? "text-slate-700" : "font-bold text-red-700"}>{c.label}</span>
              {c.detail && <span className="ml-1 text-xs text-slate-500">— {c.detail}</span>}
            </div>
          </li>
        ))}
      </ul>

      {!ev.isFinal && ev.tieBibs.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <div className="text-sm font-extrabold text-amber-800">
            Seri di garis kuota (tanda {ev.cutoff}): {ev.tieBibs.map(participantName).join(", ")}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={resolution === "auto"} onChange={() => setResolution("auto")} /> Otomatis — tepat kuota (no. dada terkecil lolos)
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={resolution === "all"} onChange={() => setResolution("all")} /> Loloskan semua yang seri
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={resolution === "eliminate"} onChange={() => setResolution("eliminate")} /> Gugurkan semua yang seri
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={resolution === "manual"} onChange={() => setResolution("manual")} /> Pilih manual
            </label>
          </div>
          {resolution === "manual" && (
            <div className="mt-2 flex flex-wrap gap-2">
              {ev.tieBibs.map((b) => (
                <label key={b} className="flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={manual.has(b)}
                    onChange={() => setManual((s) => { const n = new Set(s); if (n.has(b)) n.delete(b); else n.add(b); return n; })}
                  />
                  {b} — {participantName(b)}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {!ev.isFinal && ev.tieBibs.length === 0 && ev.rows.length > 0 && (
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <div className="text-xs font-extrabold uppercase text-emerald-700">Preview Lolos ({ev.advancingPreview?.length ?? 0})</div>
            <div className="mt-1 text-xs font-semibold text-emerald-900">{(ev.advancingPreview ?? []).map((b) => `${b} ${participantName(b)}`).join(", ") || "-"}</div>
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50 p-3">
            <div className="text-xs font-extrabold uppercase text-red-700">Preview Gugur ({ev.eliminatingPreview?.length ?? 0})</div>
            <div className="mt-1 text-xs font-semibold text-red-900">{(ev.eliminatingPreview ?? []).map((b) => `${b} ${participantName(b)}`).join(", ") || "-"}</div>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {round.status === "closed" ? (
          <>
            <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              Saya sudah memeriksa hasilnya
            </label>
            <button
              onClick={doExecute}
              disabled={!ev.canProceed || !checked || busy}
              className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? "Mengeksekusi..." : ev.isFinal ? "Finalisasi" : "Eksekusi Eliminasi"}
            </button>
          </>
        ) : (
          <button onClick={doRollback} className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-extrabold text-amber-800 hover:bg-amber-100">
            Rollback Eliminasi
          </button>
        )}
        <span className="text-xs text-slate-500">Validasi diulang di dalam RPC Postgres (atomik); server menolak bila ronde belum closed.</span>
      </div>
    </div>
  );
}
