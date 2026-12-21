"use client";

/**
 * Tab Juri (V2 bagian B.2 & J) + v4.1.0:
 * - Tambah satu juri ATAU "buat cepat N juri" (PIN bersama opsional).
 * - Nomor juri TAMPILAN selalu berurutan 1..N (turunan dari urutan; hapus/geser
 *   langsung rapat tanpa celah). Relasi data tetap pakai ID internal stabil.
 * - Dialog Tugas = checkbox sungguhan + pencarian + pilih semua
 *   (sebelumnya hanya kotak teks — keluhan "tidak bisa diklik").
 * - PANEL JURI: buat/ubah nama/hapus panel, pilih anggota, tugaskan panel ke
 *   kategori (beberapa kategori sekaligus). Satu juri boleh ada di banyak panel.
 * - Status aktif/nonaktif, online, sesi, jumlah kiriman pada ronde aktif.
 */
import { useMemo, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { addJudge, quickAddJudges, updateJudge, setJudgePin, deleteJudge, reorderDocs, revokeSession, confirmSession, addPanel, updatePanel, deletePanel, assignPanelToCategories } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { CategoryDoc, JudgeDoc, PanelDoc, WithId } from "@/lib/types";

function isOnline(lastSeen: { seconds: number } | undefined | null): boolean {
  if (!lastSeen) return false;
  return Date.now() - lastSeen.seconds * 1000 < 120_000;
}

/** Dialog centang generik: pencarian + pilih semua + daftar checkbox yang
 *  benar-benar bisa diklik (dipakai utk Tugas juri, anggota panel, penugasan). */
function CheckDialog({
  title,
  note,
  items,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  onSave,
  onClose,
  saveLabel = "Simpan",
}: {
  title: string;
  note?: string;
  items: { id: string; label: string; hint?: string }[];
  selected: string[];
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
  onSave: () => void;
  onClose: () => void;
  saveLabel?: string;
}) {
  const [q, setQ] = useState("");
  const shown = items.filter((it) => it.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-b border-slate-200 p-4">
          <h3 className="text-base font-extrabold text-slate-900">{title}</h3>
          {note && <p className="mt-1 text-xs font-semibold text-slate-500">{note}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari…"
              className="min-w-[160px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
            />
            <button onClick={onSelectAll} className="rounded-lg bg-brand-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-brand-700">
              Pilih Semua ({shown.length})
            </button>
            <button onClick={onClear} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold hover:bg-slate-50">
              Kosongkan
            </button>
          </div>
        </div>
        <div className="min-h-[120px] flex-1 overflow-y-auto p-2">
          {shown.map((it) => {
            const on = selected.includes(it.id);
            return (
              <label
                key={it.id}
                className={`mb-1 flex cursor-pointer select-none items-center gap-3 rounded-xl border px-3 py-2.5 transition ${on ? "border-brand-300 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}
              >
                <input type="checkbox" checked={on} onChange={() => onToggle(it.id)} className="h-4 w-4 accent-[#1d4ed8]" />
                <span className="min-w-0 flex-1 text-sm font-bold text-slate-800">
                  {it.label}
                  {it.hint && <span className="ml-1 text-xs font-semibold text-slate-400">{it.hint}</span>}
                </span>
              </label>
            );
          })}
          {shown.length === 0 && <p className="p-4 text-center text-sm text-slate-400">Tidak ada yang cocok.</p>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 p-3">
          <span className="text-xs font-bold text-slate-500">{selected.length} dipilih</span>
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold hover:bg-slate-50">Batal</button>
            <button onClick={onSave} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-emerald-700">{saveLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function JudgesTab({ actor }: { actor: string }) {
  const { eventId, judges, panels, sessions, categories, activeCategory, activeRound, votes, event, refreshAll } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [quickCount, setQuickCount] = useState("");
  const [quickPin, setQuickPin] = useState("");
  const [busy, setBusy] = useState(false);

  // Dialog: Tugas per juri
  const [tasksFor, setTasksFor] = useState<{ id: string; name: string } | null>(null);
  const [taskSel, setTaskSel] = useState<string[]>([]);
  // Dialog: anggota panel
  const [membersFor, setMembersFor] = useState<string | null>(null);
  const [memberSel, setMemberSel] = useState<string[]>([]);
  // Dialog: tugaskan panel ke kategori (panelId | "__none__")
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [assignSel, setAssignSel] = useState<string[]>([]);

  const pinModeOn = event?.pinRequired === true;
  const dances = activeCategory?.dances ?? [];

  // Nomor tampilan = posisi urutan (1..N, tanpa celah). ID internal tetap dipakai
  // untuk semua relasi data — nomor hanya untuk ditampilkan.
  const sortedJudges = useMemo(() => [...judges].sort((a, b) => a.order - b.order), [judges]);
  const sortedPanels = useMemo(() => [...panels].sort((a, b) => a.order - b.order), [panels]);
  const nextOrder = judges.length ? Math.max(...judges.map((j) => j.order)) + 1 : 1;
  const displayNextNo = judges.length + 1;

  const judgeName = (id: string) => judges.find((j) => j.id === id)?.name ?? id;
  const catById = (id: string) => categories.find((c) => c.id === id);
  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "—";
  const membersOf = (p: WithId<PanelDoc>) => p.memberIds.map(judgeName);

  const doAdd = async () => {
    if (!name.trim()) {
      toast("warn", "Isi nama juri");
      return;
    }
    if (pinModeOn && !pin.trim()) {
      toast("warn", "Event ini memakai mode PIN — isi PIN 4-6 angka");
      return;
    }
    setBusy(true);
    try {
      await addJudge(actor, eventId, name, pin.trim(), nextOrder);
      setName("");
      setPin("");
      toast("success", `Juri "${name}" ditambahkan (tampil sebagai #${displayNextNo})`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doQuickAdd = async () => {
    const n = parseInt(quickCount, 10);
    if (!Number.isFinite(n) || n < 1) {
      toast("warn", "Isi jumlah juri, mis. 5");
      return;
    }
    if (pinModeOn && !quickPin.trim()) {
      toast("warn", "Event ini memakai mode PIN — isi PIN bersama 4-6 angka");
      return;
    }
    const ok = await modal.confirm({
      title: `Buat ${n} juri sekaligus?`,
      message: `Akan dibuat "Juri ${displayNextNo}" s/d "Juri ${displayNextNo + n - 1}"${quickPin.trim() ? ` dengan PIN bersama ${quickPin.trim()}` : " tanpa PIN"}. Nama bisa diubah per juri setelah ini.`,
      confirmLabel: "Buat",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await quickAddJudges(actor, eventId, n, quickPin.trim(), nextOrder);
      setQuickCount("");
      setQuickPin("");
      toast("success", `${n} juri dibuat`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doPin = async (id: string, jname: string) => {
    const p = await modal.prompt({
      title: `Atur PIN — ${jname}`,
      message: pinModeOn
        ? "PIN 4-6 angka, dipakai juri untuk masuk."
        : "Event ini mode TANPA PIN — PIN hanya dipakai bila operator mengaktifkan mode PIN di tab Sesi.",
      initial: "",
    });
    if (!p) return;
    try {
      await setJudgePin(actor, eventId, id, p.trim());
      toast("success", "PIN diganti");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  // v4.1.0: dialog Tugas = checkbox + pencarian (mengganti kotak teks lama)
  const openTasks = (j: WithId<JudgeDoc>) => {
    setTasksFor({ id: j.id, name: j.name });
    setTaskSel(Array.isArray(j.allowedCategories) ? j.allowedCategories : []);
  };
  const saveTasks = async () => {
    if (!tasksFor) return;
    try {
      await updateJudge(actor, eventId, tasksFor.id, { allowedCategories: taskSel });
      toast("success", taskSel.length === 0 ? "Juri ini boleh menilai SEMUA kategori" : `Tugas disimpan: ${taskSel.length} kategori`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setTasksFor(null);
  };

  const doDelete = async (id: string, jname: string) => {
    const ok = await modal.confirm({
      title: `Hapus juri ${jname}?`,
      message: "Juri tidak bisa login lagi. Riwayat suara tetap tersimpan. NOMOR juri lain otomatis menyesuaikan (1..N rapat tanpa celah).",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    try {
      await deleteJudge(actor, eventId, id, jname);
      toast("success", "Juri dihapus — nomor juri lain langsung menyesuaikan");
      void refreshAll();
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doReorder = (id: string, dir: -1 | 1) => {
    reorderDocs(actor, eventId, ["events", eventId, "judges"], judges, id, dir, "juri").catch((e) => toast("error", e.message));
  };

  const doRename = async (id: string, oldName: string) => {
    const n = await modal.prompt({ title: "Ganti Nama Juri", initial: oldName });
    if (!n?.trim()) return;
    await updateJudge(actor, eventId, id, { name: n.trim() });
    toast("success", "Nama diubah");
  };

  const submittedByJudge = (judgeId: string): number =>
    dances.filter((d) => votes.some((v) => v.judgeId === judgeId && v.dance === d && v.locked)).length;

  // ================= PANEL (v4.1.0) =================
  const doAddPanel = async () => {
    const n = await modal.prompt({ title: "Buat Panel Baru", message: "Nama bebas, mis. Panel 1 / Panel A / Panel Senja", initial: `Panel ${panels.length + 1}` });
    if (!n?.trim()) return;
    try {
      await addPanel(actor, eventId, n.trim(), panels.length ? Math.max(...panels.map((p) => p.order)) + 1 : 1);
      toast("success", `Panel "${n.trim()}" dibuat`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doRenamePanel = async (p: WithId<PanelDoc>) => {
    const n = await modal.prompt({ title: "Ganti Nama Panel", initial: p.name });
    if (!n?.trim()) return;
    try {
      await updatePanel(actor, eventId, p.id, { name: n.trim() });
      toast("success", "Nama panel diubah");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doDeletePanel = async (p: WithId<PanelDoc>) => {
    const ok = await modal.confirm({
      title: `Hapus ${p.name}?`,
      message: "Kategori yang di-tugaskan ke panel ini akan kembali memakai aturan Tugas per juri.",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    try {
      await deletePanel(actor, eventId, p.id);
      toast("success", "Panel dihapus");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const openMembers = (p: WithId<PanelDoc>) => {
    setMembersFor(p.id);
    setMemberSel(p.memberIds);
  };
  const saveMembers = async () => {
    if (!membersFor) return;
    try {
      await updatePanel(actor, eventId, membersFor, { memberIds: memberSel });
      toast("success", `Anggota panel disimpan (${memberSel.length} juri)`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setMembersFor(null);
  };

  const openAssign = (panelId: string | null) => {
    setAssignFor(panelId ?? "__none__");
    // pra-pilih kategori yang SUDAH pakai panel ini (atau tanpa panel)
    setAssignSel(categories.filter((c) => (panelId ? c.panelId === panelId : !c.panelId)).map((c) => c.id));
  };
  const saveAssign = async () => {
    if (!assignFor || assignSel.length === 0) {
      toast("warn", "Pilih minimal satu kategori");
      return;
    }
    try {
      await assignPanelToCategories(actor, eventId, assignFor === "__none__" ? null : assignFor, assignSel);
      toast("success", assignFor === "__none__" ? `Panel dilepas dari ${assignSel.length} kategori` : `${panelName(assignFor)} ditugaskan ke ${assignSel.length} kategori`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setAssignFor(null);
  };

  const panelOfCat = (c: WithId<CategoryDoc>) => (c.panelId ? panels.find((p) => p.id === c.panelId) ?? null : null);

  return (
    <div className="space-y-4">
      {/* Mode PIN info */}
      <section className={`rounded-2xl border p-4 text-sm font-bold ${pinModeOn ? "border-amber-300 bg-amber-50 text-amber-800" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}>
        {pinModeOn
          ? "Mode PIN AKTIF: juri wajib memasukkan PIN setelah memilih nomor juri. Ubah di tab Sesi bila ingin mode tanpa PIN."
          : "Mode TANPA PIN: juri cukup kode lomba + memilih nomor juri + MASUK. Aktifkan PIN di tab Sesi bila perlu pengamanan tambahan."}
      </section>

      {/* Panel Juri */}
      <section className="rounded-2xl border border-brand-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Panel Juri</h2>
            <p className="mt-1 text-xs text-slate-500">
              Kelompokkan juri (3/5/7, bebas) lalu tugaskan satu klik ke kategori. Satu juri boleh ada di beberapa panel.
              Kategori dgn panel: <b>hanya anggota panel</b> yang bisa menilai &amp; dihitung.
            </p>
          </div>
          <button onClick={doAddPanel} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">+ Buat Panel</button>
        </div>

        {sortedPanels.length > 0 ? (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {sortedPanels.map((p, i) => (
              <div key={p.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-extrabold text-slate-900">
                    <span className="mr-1.5 rounded-md bg-brand-100 px-1.5 py-0.5 text-xs text-brand-700">P{i + 1}</span>
                    {p.name}
                    <span className="ml-2 text-xs font-bold text-slate-400">{p.memberIds.length} juri</span>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={() => openMembers(p)} className="rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-brand-700">Anggota</button>
                    <button onClick={() => openAssign(p.id)} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700">Tugaskan</button>
                  </div>
                </div>
                <div className="mt-1.5 text-xs font-semibold text-slate-600">
                  {p.memberIds.length === 0 ? "Belum ada anggota" : membersOf(p).join(", ")}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[...categories].filter((c) => c.panelId === p.id).map((c) => (
                    <span key={c.id} className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700">
                      {c.name}
                    </span>
                  ))}
                </div>
                <div className="mt-2 flex gap-1.5">
                  <button onClick={() => doRenamePanel(p)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold hover:bg-white">Nama</button>
                  <button onClick={() => openAssign(null)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold hover:bg-white">Lepas Panel</button>
                  <button onClick={() => doDeletePanel(p)} className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-100">Hapus</button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-sm text-slate-500">
            Belum ada panel. Tanpa panel, penugasan memakai tombol Tugas per juri (daftar kategori).
          </p>
        )}

        {/* Ringkasan penugasan panel per kategori */}
        {categories.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-extrabold uppercase text-slate-400">Ringkasan: kategori → panel (anggota)</div>
            <div className="mt-1.5 space-y-1">
              {[...categories].sort((a, b) => a.order - b.order).map((c) => {
                const pnl = panelOfCat(c);
                return (
                  <div key={c.id} className="text-xs font-semibold text-slate-600">
                    • {c.name} → {pnl ? <b className="text-brand-700">{pnl.name} ({membersOf(pnl).join(", ") || "kosong"})</b> : <span className="text-slate-400">tanpa panel (aturan Tugas per juri)</span>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Tambah juri */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Tambah Juri</h2>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Nama juri</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="mis. Bpk. Andi"
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
            />
          </div>
          <div className="w-28">
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">PIN {pinModeOn ? "" : "(opsional)"}</label>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              placeholder={pinModeOn ? "1234" : "1234 / kosong"}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold outline-none focus:border-brand-600"
            />
          </div>
          <div className="w-20">
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Nomor</label>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-sm font-extrabold">#{displayNextNo}</div>
          </div>
          <button
            onClick={doAdd}
            disabled={busy}
            className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busy ? "Menyimpan..." : "Tambah"}
          </button>
        </div>
        <div className="mt-4 border-t border-slate-100 pt-3">
          <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Buat cepat (bebas jumlah juri: 3, 5, 7, 10, 15, …)</label>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-24">
              <input
                value={quickCount}
                onChange={(e) => setQuickCount(e.target.value.replace(/\D/g, "").slice(0, 2))}
                inputMode="numeric"
                placeholder="mis. 6"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold outline-none focus:border-brand-600"
              />
            </div>
            <div className="w-36">
              <input
                value={quickPin}
                onChange={(e) => setQuickPin(e.target.value.replace(/\D/g, ""))}
                inputMode="numeric"
                placeholder={pinModeOn ? "PIN bersama" : "PIN bersama (opsional)"}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold outline-none focus:border-brand-600"
              />
            </div>
            <button
              onClick={doQuickAdd}
              disabled={busy || !quickCount}
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Buat {quickCount ? `${quickCount} Juri` : "Juri"}
            </button>
            <span className="text-xs text-slate-500">Nama default &quot;Juri N&quot; — ubah per juri lewat tombol Nama.</span>
          </div>
        </div>
      </section>

      {/* Daftar juri — nomor tampilan 1..N selalu rapat */}
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {sortedJudges.map((j, i) => {
          const online = isOnline(j.lastSeen);
          const session = sessions.find((s) => s.judgeId === j.id);
          const submitted = submittedByJudge(j.id);
          const pendingConfirm = session && session.confirmed !== true;
          const tasks = Array.isArray(j.allowedCategories) ? j.allowedCategories : [];
          const myPanels = sortedPanels.filter((p) => p.memberIds.includes(j.id));
          return (
            <div
              key={j.id}
              className={`rounded-2xl border bg-white p-4 shadow-card ${j.active ? "border-blue-200" : "border-slate-200 opacity-70"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-100 text-sm font-extrabold text-brand-700">#{i + 1}</span>
                  <div>
                    <div className="text-sm font-extrabold text-slate-900">{j.name}</div>
                    <div className="text-xs text-slate-500">
                      {online ? "Online" : "Offline"} {session ? `· perangkat ${session.id.slice(0, 6)}…` : "· belum login"}
                    </div>
                  </div>
                </div>
                <span
                  className={`h-3 w-3 rounded-full ${online ? "bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.2)]" : "bg-slate-300"}`}
                  title={online ? "Online" : "Offline"}
                />
              </div>

              <div className="mt-2 text-xs font-semibold text-slate-600">
                Tugas:{" "}
                {tasks.length === 0 ? (
                  <b className="text-slate-700">semua kategori</b>
                ) : (
                  <span className="text-brand-700">{tasks.map((id) => catById(id)?.name ?? id).join(", ")}</span>
                )}
                {myPanels.length > 0 && (
                  <span className="ml-1 text-emerald-700">· Panel: {myPanels.map((p) => p.name).join(", ")}</span>
                )}
              </div>

              {pendingConfirm && (
                <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                  Juri baru menunggu konfirmasi
                </div>
              )}

              {activeRound && dances.length > 0 && (
                <div className="mt-2 text-xs font-semibold text-slate-600">
                  Kiriman ronde aktif: <b className="text-brand-700">{submitted}/{dances.length}</b> dance {submitted === dances.length ? "✓" : ""}
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-1.5">
                <button
                  onClick={() =>
                    updateJudge(actor, eventId, j.id, { active: !j.active })
                      .then(() => toast("success", j.active ? "Juri dinonaktifkan" : "Juri diaktifkan"))
                      .catch((e) => toast("error", e.message))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50"
                >
                  {j.active ? "Nonaktifkan" : "Aktifkan"}
                </button>
                <button onClick={() => doRename(j.id, j.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Nama</button>
                <button onClick={() => openTasks(j)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Tugas</button>
                <button onClick={() => doPin(j.id, j.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">PIN</button>
                <button onClick={() => doReorder(j.id, -1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↑</button>
                <button onClick={() => doReorder(j.id, 1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↓</button>
                {session && pendingConfirm && (
                  <button
                    onClick={() => confirmSession(actor, eventId, session.id, j.id).then(() => toast("success", "Sesi dikonfirmasi")).catch((e) => toast("error", e.message))}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    Konfirmasi
                  </button>
                )}
                {session && (
                  <button
                    onClick={() => revokeSession(actor, eventId, session.id, j.id).then(() => toast("success", "Sesi dicabut")).catch((e) => toast("error", e.message))}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                  >
                    Cabut Sesi
                  </button>
                )}
                <button onClick={() => doDelete(j.id, j.name)} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100">
                  Hapus
                </button>
              </div>
            </div>
          );
        })}
        {judges.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 md:col-span-2 xl:col-span-3">
            Belum ada juri. Tambah satu per satu atau pakai &quot;Buat cepat&quot;.
          </div>
        )}
      </section>

      {/* Dialog Tugas per juri (checkbox + pencarian) */}
      {tasksFor && (
        <CheckDialog
          title={`Kategori Tugas — ${tasksFor.name}`}
          note="Juri hanya boleh menilai kategori yang dicentang. KOSONGKAN semua = boleh SEMUA kategori (aturan lama). Kategori yang punya PANEL ditentukan panel, bukan daftar ini."
          items={[...categories].sort((a, b) => a.order - b.order).map((c) => ({ id: c.id, label: c.name, hint: c.panelId ? `· ${panelName(c.panelId)}` : undefined }))}
          selected={taskSel}
          onToggle={(id) => setTaskSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
          onSelectAll={() => setTaskSel([...categories].sort((a, b) => a.order - b.order).map((c) => c.id))}
          onClear={() => setTaskSel([])}
          onSave={() => void saveTasks()}
          onClose={() => setTasksFor(null)}
        />
      )}

      {/* Dialog anggota panel */}
      {membersFor && (
        <CheckDialog
          title={`Anggota Panel — ${panelName(membersFor)}`}
          note="Centang juri anggota panel ini. Satu juri BOLEH ada di beberapa panel sekaligus."
          items={sortedJudges.map((j, i) => ({ id: j.id, label: `#${i + 1} ${j.name}`, hint: j.active ? undefined : "· nonaktif" }))}
          selected={memberSel}
          onToggle={(id) => setMemberSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
          onSelectAll={() => setMemberSel(sortedJudges.map((j) => j.id))}
          onClear={() => setMemberSel([])}
          onSave={() => void saveMembers()}
          onClose={() => setMembersFor(null)}
        />
      )}

      {/* Dialog tugaskan panel ke kategori */}
      {assignFor && (
        <CheckDialog
          title={assignFor === "__none__" ? "Lepas Panel dari Kategori" : `Tugaskan ${panelName(assignFor)} ke Kategori`}
          note="Centang satu atau BEBERAPA kategori sekaligus. Kategori terpilih akan dinilai HANYA oleh anggota panel ini (panel lama kategori otomatis diganti)."
          items={[...categories].sort((a, b) => a.order - b.order).map((c) => ({ id: c.id, label: c.name, hint: c.panelId ? `· kini: ${panelName(c.panelId)}` : undefined }))}
          selected={assignSel}
          onToggle={(id) => setAssignSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
          onSelectAll={() => setAssignSel([...categories].sort((a, b) => a.order - b.order).map((c) => c.id))}
          onClear={() => setAssignSel([])}
          onSave={() => void saveAssign()}
          onClose={() => setAssignFor(null)}
          saveLabel="Tugaskan"
        />
      )}
    </div>
  );
}
