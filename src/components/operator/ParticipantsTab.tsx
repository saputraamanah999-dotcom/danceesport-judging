"use client";

/**
 * Tab Peserta (V2 bagian F & L):
 * - Tambah (nomor dada otomatis ATAU manual), edit, hapus, impor massal, cari, filter status.
 * - Pilih banyak (checkbox) -> hapus massal dengan konfirmasi.
 * - Riwayat penilaian per peserta: rekap tanda recall per ronde (dibaca langsung dari Supabase
 *   saat dialog dibuka — data terbaru, bukan cache layar).
 */
import { useEffect, useMemo, useState } from "react";
import { sb, sbErrorText, mapParticipant, isClient } from "@/lib/supabase";
import { useEventData } from "@/lib/eventContext";
import { addParticipant, updateParticipant, deleteParticipant, bulkImportParticipants, parseBulkParticipants, reorderDocs, copyParticipantsFromCategory, restoreParticipantFromTrash, restoreEliminatedParticipant, buildParticipantCopyText } from "@/lib/operatorActions";
import { normalizeName, compareParticipants } from "@/lib/normalize";
import { copyToClipboard } from "@/lib/csv";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { CategoryDoc, ParticipantDoc, RoundDoc, VoteDoc, WithId } from "@/lib/types";

export default function ParticipantsTab({ actor }: { actor: string }) {
  const { eventId, categories, activeCategory, activeRound, rounds, bump, refreshAll } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [catId, setCatId] = useState<string>("");
  const [bib, setBib] = useState("");
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"semua" | "active" | "eliminated">("semua");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ bib: string; name: string; rows: { round: string; cells: string }[] } | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const chosenCat = categories.find((c) => c.id === catId) ?? activeCategory ?? categories[0] ?? null;
  const displayCatId = chosenCat?.id ?? "";

  // V3.2: daftar peserta mengikuti kategori yang DIPILIH di dropdown (fetch lokal,
  // real-time via postgres_changes bump) — bukan kategori aktif, agar tidak salah tampil/salah salin.
  const [chosenParticipants, setChosenParticipants] = useState<WithId<ParticipantDoc>[]>([]);
  const [trashList, setTrashList] = useState<WithId<ParticipantDoc>[]>([]);
  useEffect(() => {
    if (!eventId || !displayCatId || !isClient) {
      setChosenParticipants([]);
      setTrashList([]);
      return;
    }
    const db = sb();
    let alive = true;
    const fetchAll = async () => {
      const [live, trash] = await Promise.all([
        db.from("participants").select("*").eq("category_id", displayCatId).eq("deleted", false),
        db.from("participants").select("*").eq("category_id", displayCatId).eq("deleted", true),
      ]);
      if (!alive) return;
      if (live.error) { toast("error", sbErrorText(live.error)); return; }
      setChosenParticipants(((live.data ?? []) as Record<string, unknown>[]).map(mapParticipant).sort(compareParticipants));
      setTrashList(((trash.data ?? []) as Record<string, unknown>[]).map(mapParticipant));
    };
    void fetchAll();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, displayCatId, bump.participants ?? 0]);
  const eliminatedList = useMemo(
    () => [...chosenParticipants].sort(compareParticipants).filter((p) => p.status === "eliminated"),
    [chosenParticipants]
  );

  const doRestoreTrash = async (b: string) => {
    const ok = await modal.confirm({
      title: `Pulihkan peserta no. ${b}?`,
      message: "Peserta dikembalikan ke daftar dengan status AKTIF.",
      confirmLabel: "Pulihkan",
    });
    if (!ok) return;
    try {
      const name = await restoreParticipantFromTrash(actor, eventId, displayCatId, b);
      toast("success", `Peserta no. ${b} (${name}) dipulihkan`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doRestoreEliminated = async (p: { bib: string; name: string }) => {
    const ok = await modal.confirm({
      title: `Aktifkan kembali no. ${p.bib} (${p.name})?`,
      message: "Status gugur dibatalkan — peserta kembali AKTIF. Perhatian: peserta tidak otomatis masuk daftar lolos ronde yang sudah difinalisasi.",
      confirmLabel: "Aktifkan Kembali",
    });
    if (!ok) return;
    try {
      await restoreEliminatedParticipant(actor, eventId, displayCatId, p.bib, p.name);
      toast("success", `No. ${p.bib} diaktifkan kembali`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  // Kategori SEJENIS: nama sama (dinormalisasi), dance berbeda — untuk tombol "Terapkan".
  const sameNameSiblings = useMemo(() => {
    if (!chosenCat) return [];
    const key = normalizeName(chosenCat.name);
    if (!key) return [];
    return categories.filter((c) => c.id !== chosenCat.id && normalizeName(c.name) === key);
  }, [categories, chosenCat]);
  const [sibCounts, setSibCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    setSibCounts({});
    (async () => {
      const out: Record<string, number> = {};
      for (const s of sameNameSiblings) {
        try {
          const { count, error } = await sb().from("participants").select("id", { count: "exact", head: true }).eq("category_id", s.id).eq("deleted", false);
          out[s.id] = error ? 0 : count ?? 0;
        } catch {
          out[s.id] = 0;
        }
      }
      if (alive) setSibCounts(out);
    })();
    return () => {
      alive = false;
    };
  }, [sameNameSiblings, eventId, displayCatId]);

  const sorted = useMemo(() => [...chosenParticipants].sort(compareParticipants), [chosenParticipants]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sorted.filter((p) => {
      if (q && !p.bib.toLowerCase().includes(q) && !p.name.toLowerCase().includes(q)) return false;
      if (statusFilter !== "semua" && p.status !== statusFilter) return false;
      return true;
    });
  }, [sorted, search, statusFilter]);

  const hasAnyVotes = useMemo(
    () => rounds.some((r) => r.id && (r.status === "finalized" || r.status === "closed")),
    [rounds]
  );

  // Nomor dada otomatis: bilangan bulat terbesar yang sudah dipakai + 1
  const suggestBib = useMemo(() => {
    const nums = chosenParticipants
      .map((p) => parseInt(p.bib, 10))
      .filter((n) => Number.isFinite(n) && n >= 0);
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    return String(next);
  }, [chosenParticipants]);

  const doAdd = async () => {
    if (!displayCatId) return toast("warn", "Pilih kategori dulu");
    if (!bib.trim() || !name.trim()) return toast("warn", "Isi no. dada dan nama peserta");
    setBusy(true);
    try {
      await addParticipant(actor, eventId, displayCatId, bib, name);
      toast("success", `Peserta no. ${bib} ditambahkan`);
      setBib("");
      setName("");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doImport = async () => {
    if (!displayCatId) return toast("warn", "Pilih kategori dulu");
    const text = await modal.prompt({
      title: `Impor Massal — ${chosenCat?.name ?? ""}`,
      message: 'Tempel dari Excel/CSV atau hasil tombol "Salin Peserta". Satu baris satu peserta, format: "no dada,nama" — atau nama saja (no. dada dibuat otomatis).',
      placeholder: "101, Budi Santoso\n102, Ani Putri\nBudi Santoso (no. otomatis)",
      multiline: true,
    });
    if (!text) return;
    const rows = parseBulkParticipants(text);
    if (rows.length === 0) return toast("error", "Tidak ada baris valid. Format: no dada,nama");
    setBusy(true);
    try {
      const res = await bulkImportParticipants(actor, eventId, displayCatId, rows);
      toast("success", `${res.added.length} peserta ditambahkan, ${res.skipped.length} dilewati (no dada duplikat)`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  // V3.2: terapkan (salin) peserta dari kategori sejenis — nama sama, dance berbeda
  const doCopyFrom = async (s: WithId<CategoryDoc>) => {
    if (!chosenCat) return;
    const ok = await modal.confirm({
      title: `Terapkan peserta dari "${s.name}" (dance ${s.dances.join(", ")})?`,
      message: `Semua peserta kategori itu disalin ke kategori ini (dance ${chosenCat.dances.join(", ")}). No. dada/nama yang sudah ada dilewati. Dance & ronde kategori ini tetap dikelola terpisah.`,
      confirmLabel: "Terapkan",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await copyParticipantsFromCategory(actor, eventId, s.id, chosenCat.id);
      toast(
        "success",
        res.copied > 0
          ? `${res.copied} peserta disalin${res.skipped > 0 ? `, ${res.skipped} dilewati (sudah ada)` : ""}`
          : `Tidak ada yang perlu disalin${res.skipped > 0 ? ` — ${res.skipped} peserta sudah ada di sini` : " (kategori asal kosong)"}`
      );
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doEdit = async (b: string, oldName: string) => {
    const n = await modal.prompt({ title: `Ganti Nama — No. ${b}`, initial: oldName });
    if (!n?.trim()) return;
    await updateParticipant(actor, eventId, displayCatId, b, { name: n.trim() });
    toast("success", "Nama diubah");
  };

  const doDelete = async (b: string) => {
    const ok = await modal.confirm({
      title: `Hapus peserta no. ${b}?`,
      message: hasAnyVotes
        ? "PERINGATAN: kategori ini sudah memiliki ronde berjalan. Penghapusan ditolak bila kategori sudah punya suara juri (gunakan eliminasi untuk menggugurkan)."
        : "Peserta dipindahkan ke panel Pemulihan — masih bisa dipulihkan bila terhapus tak sengaja.",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    try {
      await deleteParticipant(actor, eventId, displayCatId, b);
      setSelected((s) => {
        const n = new Set(s);
        n.delete(b);
        return n;
      });
      toast("success", "Peserta dihapus");
      void refreshAll();
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doDeleteSelected = async () => {
    if (selected.size === 0) return;
    const ok = await modal.confirm({
      title: `Hapus ${selected.size} peserta terpilih?`,
      message: "Peserta pada kategori yang sudah punya suara akan ditolak otomatis (riwayat kompetisi aman).",
      danger: true,
      confirmLabel: "Hapus Semua",
    });
    if (!ok) return;
    setBusy(true);
    let deleted = 0;
    let rejected = 0;
    for (const b of selected) {
      try {
        await deleteParticipant(actor, eventId, displayCatId, b);
        deleted += 1;
      } catch {
        rejected += 1;
      }
    }
    setSelected(new Set());
    setBusy(false);
    toast(rejected ? "warn" : "success", `${deleted} dihapus${rejected ? `, ${rejected} ditolak (sudah ada suara)` : ""}`);
    void refreshAll();
  };

  const doShowHistory = async (p: { bib: string; name: string }) => {
    if (!displayCatId || !isClient) return;
    setHistoryLoading(true);
    setHistory({ bib: p.bib, name: p.name, rows: [] });
    try {
      const db = sb();
      const { data: rRows } = await db.from("rounds").select("id, index, type").eq("category_id", displayCatId).order("index");
      const rowsOut: { round: string; cells: string }[] = [];
      for (const rr of (rRows ?? []) as { id: string; index: number; type: string }[]) {
        const { data: vRows } = await db.from("votes").select("dance, recall, ranking").eq("round_id", rr.id);
        const cells: string[] = [];
        for (const v of (vRows ?? []) as { dance: string; recall: string[] | null; ranking: Record<string, number> | null }[]) {
          if (rr.type === "Final") {
            const rank = v.ranking?.[p.bib];
            if (rank != null) cells.push(`${v.dance} rank ${rank}`);
          } else if ((v.recall ?? []).includes(p.bib)) {
            cells.push(`${v.dance} ✓`);
          }
        }
        rowsOut.push({
          round: `Ronde ${rr.index} — ${rr.type}`,
          cells: cells.length ? cells.join(" · ") : "tidak dipilih / belum ada suara",
        });
      }
      setHistory({ bib: p.bib, name: p.name, rows: rowsOut });
    } catch {
      setHistory({ bib: p.bib, name: p.name, rows: [] });
    }
    setHistoryLoading(false);
  };

  return (
    <div className="space-y-4">
      {/* Pilih kategori */}
      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <label className="text-xs font-bold uppercase text-slate-500">Kategori:</label>
        <select
          value={displayCatId}
          onChange={(e) => {
            setCatId(e.target.value);
            setSelected(new Set());
          }}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none focus:border-brand-600"
        >
          {categories.length === 0 && <option value="">(belum ada kategori)</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.order} {c.name}
              {activeCategory?.id === c.id ? " (aktif)" : ""}
            </option>
          ))}
        </select>
        {chosenCat && <span className="text-xs text-slate-500">Dance: {chosenCat.dances.join(", ")}</span>}
        <div className="ml-auto flex gap-2">
          <button
            onClick={() =>
              copyToClipboard(buildParticipantCopyText(chosenParticipants)).then((ok) =>
                toast(ok ? "success" : "warn", ok ? `${chosenParticipants.length} peserta disalin (no. dada,nama) — tempel di Impor Massal kategori mana pun` : "Tidak bisa menyalin")
              )
            }
            disabled={chosenParticipants.length === 0}
            className="rounded-lg bg-brand-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-brand-700 disabled:opacity-40"
            title="Salin semua peserta kategori ini untuk ditempel di Impor Massal kategori lain"
          >
            Salin Peserta
          </button>
          <button onClick={doImport} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">
            Impor Massal
          </button>
        </div>
      </section>

      {/* V3.2: Terapkan peserta dari kategori sejenis (nama sama, dance beda) */}
      {chosenCat && sameNameSiblings.length > 0 && (
        <section className="rounded-2xl border border-brand-300 bg-brand-50 p-4 shadow-card">
          <div className="text-xs font-extrabold text-brand-800">
            ⇄ Kategori sejenis ditemukan — nama sama “{chosenCat.name}” dengan dance berbeda:
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {sameNameSiblings.map((s) => (
              <button
                key={s.id}
                onClick={() => doCopyFrom(s)}
                disabled={busy}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Terapkan dari dance {s.dances.join(", ")} · {sibCounts[s.id] ?? "…"} peserta
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] font-semibold text-brand-700">
            Satu klik menyalin seluruh peserta kategori itu ke kategori ini — idempoten (no. dada/nama yang sudah ada dilewati). Dance & ronde kategori ini tetap dikelola terpisah.
          </p>
        </section>
      )}

      {/* V3.3: PEMULIHAN PESERTA — pulihkan terhapus & aktifkan kembali yang gugur */}
      {chosenCat && (trashList.length > 0 || eliminatedList.length > 0) && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-amber-900">♻ Pemulihan Peserta — {chosenCat.name}</h2>
            <span className="rounded-full bg-white px-3 py-1 text-[11px] font-extrabold text-amber-800">
              {trashList.length} terhapus · {eliminatedList.length} gugur
            </span>
          </div>

          {trashList.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold text-amber-800">Terhapus tak sengaja — pulihkan kembali:</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {trashList.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => doRestoreTrash(t.bib)}
                    className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-extrabold text-amber-900 shadow-sm ring-1 ring-amber-300 hover:bg-amber-100"
                  >
                    ↩ {t.bib} · {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {eliminatedList.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold text-amber-800">Peserta gugur — aktifkan kembali (juga untuk hasil gugur otomatis):</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {eliminatedList.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => doRestoreEliminated(p)}
                    className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-extrabold text-slate-700 shadow-sm ring-1 ring-slate-300 hover:bg-slate-100"
                  >
                    ♻ {p.bib} · {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-2 text-[11px] font-semibold text-amber-700">
            Data pemulihan tersimpan per kategori. Peserta yang dipulihkan kembali berstatus AKTIF.
          </p>
        </section>
      )}

      {/* Tambah peserta */}
      {chosenCat && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-28">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">No. dada</label>
              <div className="flex gap-1">
                <input
                  value={bib}
                  onChange={(e) => setBib(e.target.value.trim())}
                  placeholder={suggestBib}
                  className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold outline-none focus:border-brand-600"
                />
                <button
                  onClick={() => setBib(suggestBib)}
                  title="Pakai nomor otomatis"
                  className="flex-none rounded-xl border border-slate-300 bg-slate-50 px-2.5 text-xs font-extrabold text-slate-600 hover:bg-slate-100"
                >
                  Oto
                </button>
              </div>
            </div>
            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Nama peserta</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && doAdd()}
                placeholder="mis. Budi Santoso"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
              />
            </div>
            <button onClick={doAdd} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? "Menyimpan..." : "Tambah"}
            </button>
          </div>
        </section>
      )}

      {/* Toolbar pencarian + aksi massal */}
      <section className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari no. dada / nama..."
          className="min-w-[180px] flex-1 rounded-full border border-slate-300 px-4 py-2 text-sm font-medium outline-none focus:border-brand-600"
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none">
          <option value="semua">Semua status</option>
          <option value="active">Aktif</option>
          <option value="eliminated">Gugur</option>
        </select>
        <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-700">{filtered.length} peserta</span>
        {filtered.length > 0 && (
          <button
            onClick={() => setSelected(selected.size === filtered.length ? new Set() : new Set(filtered.map((p) => p.bib)))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50"
          >
            {selected.size === filtered.length && selected.size > 0 ? "Batal pilih semua" : "Pilih semua"}
          </button>
        )}
        {selected.size > 0 && (
          <button onClick={doDeleteSelected} disabled={busy} className="rounded-lg bg-red-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50">
            {busy ? "Menghapus..." : `Hapus (${selected.size})`}
          </button>
        )}
      </section>

      {/* Tabel peserta */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5">Pilih</th>
                <th className="px-3 py-2.5">No.</th>
                <th className="px-3 py-2.5">No. dada</th>
                <th className="px-3 py-2.5">Nama</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className={`border-b border-slate-100 ${selected.has(p.bib) ? "bg-red-50/50" : ""}`}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(p.bib)}
                      onChange={() =>
                        setSelected((s) => {
                          const n = new Set(s);
                          if (n.has(p.bib)) n.delete(p.bib);
                          else n.add(p.bib);
                          return n;
                        })
                      }
                      className="h-4 w-4"
                    />
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-slate-500">{p.order}</td>
                  <td className="px-3 py-2 font-mono font-extrabold text-brand-700">{p.bib}</td>
                  <td className="px-3 py-2 font-semibold">{p.name}</td>
                  <td className="px-3 py-2">
                    {p.status === "eliminated" ? (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-extrabold text-red-700">
                        Gugur (ronde {rounds.find((r) => r.id === p.eliminatedInRoundId)?.index ?? "?"})
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-extrabold text-emerald-700">Aktif</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        onClick={() => reorderDocs(actor, eventId, ["events", eventId, "categories", displayCatId, "participants"], chosenParticipants, p.id, -1, "peserta").catch((e) => toast("error", e.message))}
                        className="rounded-md border border-slate-200 px-1.5 py-1 text-xs font-bold hover:bg-slate-50"
                      >
                        ↑
                      </button>
                      <button
                        onClick={() => reorderDocs(actor, eventId, ["events", eventId, "categories", displayCatId, "participants"], chosenParticipants, p.id, 1, "peserta").catch((e) => toast("error", e.message))}
                        className="rounded-md border border-slate-200 px-1.5 py-1 text-xs font-bold hover:bg-slate-50"
                      >
                        ↓
                      </button>
                      <button onClick={() => doShowHistory(p)} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-bold hover:bg-slate-50">Riwayat</button>
                      <button onClick={() => doEdit(p.bib, p.name)} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-bold hover:bg-slate-50">Edit</button>
                      {p.status === "eliminated" && (
                        <button onClick={() => doRestoreEliminated(p)} className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100">Pulihkan</button>
                      )}
                      <button onClick={() => doDelete(p.bib)} className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-100">Hapus</button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-sm text-slate-500">
                    {displayCatId
                      ? chosenParticipants.length === 0
                        ? "Belum ada peserta. Gunakan tombol ⇄ Terapkan di atas untuk menyalin dari kategori sejenis, atau tambah manual / Impor Massal."
                        : "Tidak ada peserta yang cocok dengan pencarian/filter."
                      : "Buat kategori terlebih dahulu di tab Kategori."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {activeRound && (
        <p className="text-xs text-slate-500">
          Ronde aktif saat ini: #{activeRound.index} {activeRound.type} ({activeRound.status}) — kuota {activeRound.quota}.
        </p>
      )}

      {/* Riwayat penilaian */}
      {history && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm" onClick={() => setHistory(null)}>
          <div className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">
                Riwayat — No. {history.bib} <span className="text-sm font-semibold text-slate-500">{history.name}</span>
              </h3>
              <button onClick={() => setHistory(null)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-200">Tutup</button>
            </div>
            {historyLoading ? (
              <p className="py-8 text-center text-sm text-slate-500">Memuat dari Supabase...</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase text-slate-500">
                    <th className="px-2 py-2">Ronde</th>
                    <th className="px-2 py-2">Hasil penilaian juri</th>
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map((r, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="px-2 py-2 font-semibold text-slate-600">{r.round}</td>
                      <td className="px-2 py-2">{r.cells}</td>
                    </tr>
                  ))}
                  {history.rows.length === 0 && (
                    <tr><td colSpan={2} className="py-6 text-center text-sm text-slate-500">Belum ada ronde pada kategori ini.</td></tr>
                  )}
                </tbody>
              </table>
            )}
            <p className="mt-2 text-xs text-slate-400">Data dibaca langsung dari Supabase saat dialog dibuka.</p>
          </div>
        </div>
      )}
    </div>
  );
}
