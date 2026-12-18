"use client";

import { useMemo, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { addParticipant, updateParticipant, deleteParticipant, bulkImportParticipants, parseBulkParticipants, reorderDocs } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";

export default function ParticipantsTab({ actor }: { actor: string }) {
  const { eventId, event, categories, participants, activeCategory, activeRound, rounds } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [catId, setCatId] = useState<string>("");
  const [bib, setBib] = useState("");
  const [name, setName] = useState("");

  const chosenCat = categories.find((c) => c.id === catId) ?? activeCategory ?? categories[0] ?? null;
  const displayCatId = chosenCat?.id ?? "";

  const sorted = useMemo(() => [...participants].sort((a, b) => a.order - b.order), [participants]);

  const hasAnyVotes = useMemo(() => {
    // kategori pilihan sudah punya suara? (cek client-side ringan: ronde finalized/closed ada & ada kiriman)
    return rounds.some((r) => r.id && (r.status === "finalized" || r.status === "closed"));
  }, [rounds]);

  const doAdd = async () => {
    if (!displayCatId) return toast("warn", "Pilih kategori dulu");
    try {
      await addParticipant(actor, eventId, displayCatId, bib, name);
      setBib("");
      setName("");
      toast("success", `Peserta no. ${bib} ditambahkan`);
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doImport = async () => {
    if (!displayCatId) return toast("warn", "Pilih kategori dulu");
    const text = await modal.prompt({
      title: `Impor Massal — ${chosenCat?.name ?? ""}`,
      message: 'Tempel dari Excel/CSV. Satu baris satu peserta, format: "no dada,nama".',
      placeholder: "101, Budi Santoso\n102, Ani Putri",
      multiline: true,
    });
    if (!text) return;
    const rows = parseBulkParticipants(text);
    if (rows.length === 0) return toast("error", "Tidak ada baris valid. Format: no dada,nama");
    try {
      const res = await bulkImportParticipants(actor, eventId, displayCatId, rows);
      toast("success", `${res.added.length} peserta ditambahkan, ${res.skipped.length} dilewati (no dada duplikat)`);
    } catch (e) {
      toast("error", (e as Error).message);
    }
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
        ? "PERINGATAN: kategori ini sudah memiliki ronde berjalan. Penghapusan akan ditolak bila kategori sudah punya suara juri."
        : "Peserta dihapus permanen.",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    try {
      await deleteParticipant(actor, eventId, displayCatId, b);
      toast("success", "Peserta dihapus");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      {/* Pilih kategori */}
      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <label className="text-xs font-bold uppercase text-slate-500">Kategori:</label>
        <select
          value={displayCatId}
          onChange={(e) => setCatId(e.target.value)}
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
        {chosenCat && <span className="text-xs text-slate-500">Dansa: {chosenCat.dances.join(", ")}</span>}
        <div className="ml-auto flex gap-2">
          <button onClick={doImport} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">
            Impor Massal
          </button>
        </div>
      </section>

      {/* Tambah peserta */}
      {chosenCat && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-28">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">No. dada</label>
              <input
                value={bib}
                onChange={(e) => setBib(e.target.value.trim())}
                placeholder="101"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold outline-none focus:border-brand-600"
              />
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
            <button onClick={doAdd} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
              Tambah
            </button>
          </div>
        </section>
      )}

      {/* Tabel peserta */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2.5">No.</th>
              <th className="px-3 py-2.5">No. dada</th>
              <th className="px-3 py-2.5">Nama</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.id} className="border-b border-slate-100">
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
                      onClick={() => reorderDocs(actor, eventId, ["events", eventId, "categories", displayCatId, "participants"], participants, p.id, -1, "peserta").catch((e) => toast("error", e.message))}
                      className="rounded-md border border-slate-200 px-1.5 py-1 text-xs font-bold hover:bg-slate-50"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => reorderDocs(actor, eventId, ["events", eventId, "categories", displayCatId, "participants"], participants, p.id, 1, "peserta").catch((e) => toast("error", e.message))}
                      className="rounded-md border border-slate-200 px-1.5 py-1 text-xs font-bold hover:bg-slate-50"
                    >
                      ↓
                    </button>
                    <button onClick={() => doEdit(p.bib, p.name)} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-bold hover:bg-slate-50">Edit</button>
                    <button onClick={() => doDelete(p.bib)} className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-100">Hapus</button>
                  </div>
                </td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-slate-500">
                  {displayCatId ? "Belum ada peserta. Gunakan tambah manual atau Impor Massal." : "Buat kategori terlebih dahulu di tab Kategori."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {activeRound && (
        <p className="text-xs text-slate-500">
          Ronde aktif saat ini: #{activeRound.index} {activeRound.type} ({activeRound.status}) — kuota {activeRound.quota}.
          {" "}{event?.status === "berlangsung" ? "" : ""}
        </p>
      )}
    </div>
  );
}
