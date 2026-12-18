"use client";

import { useMemo, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import {
  createCategory,
  updateCategory,
  deleteCategory,
  reorderDocs,
  mergeCategories,
  unmergeCategory,
  setActiveRound,
} from "@/lib/operatorActions";
import { DANCE_CODES, DANCE_NAMES, MAX_DANCES, danceName } from "@/lib/dances";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";

export default function CategoriesTab({ actor }: { actor: string }) {
  const { eventId, categories } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newDances, setNewDances] = useState<string[]>([]);
  const [newName, setNewName] = useState("");

  const filtered = useMemo(
    () => categories.filter((c) => c.name.toLowerCase().includes(search.trim().toLowerCase())),
    [categories, search]
  );
  const grouped = new Map<string, number>();
  categories.forEach((c) => grouped.set(c.groupKey, (grouped.get(c.groupKey) ?? 0) + 1));

  const toggleSelect = (id: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const doCreate = async () => {
    try {
      const res = await createCategory(actor, eventId, newName, newDances);
      if (!res.ok && res.duplicateId) {
        const merge = await modal.confirm({
          title: "Nama kategori sudah ada",
          message: `Kategori "${res.duplicateName}" dengan nama serupa sudah ada.\n\nGABUNGKAN = masuk grup hasil yang sama (kategori kembar nama).\nBATAL = buat terpisah sebagai kategori baru.`,
          confirmLabel: "Gabungkan",
        });
        if (merge) {
          const dup = categories.find((c) => c.id === res.duplicateId);
          const created = await createCategory(actor, eventId, newName, newDances, {
            duplicateKey: dup?.groupKey,
          });
          if (created.ok) toast("success", "Kategori dibuat dalam grup gabungan");
        } else {
          const created = await createCategory(actor, eventId, newName, newDances, {
            duplicateKey: `separate-${Date.now()}`,
          });
          if (created.ok) toast("success", "Kategori terpisah dibuat");
        }
        setNewName("");
        setNewDances([]);
        return;
      }
      if (res.ok) {
        toast("success", "Kategori dibuat");
        setNewName("");
        setNewDances([]);
      }
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doEditDances = async (id: string, current: string[], cname: string) => {
    const input = await modal.prompt({
      title: `Atur Dansa — ${cname}`,
      message:
        "Kode dansa dipisah koma (maks 5).\n" + DANCE_CODES.map((c) => `${c}=${DANCE_NAMES[c]}`).join(", "),
      initial: current.join(","),
    });
    if (!input) return;
    const codes = input
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => (DANCE_CODES as readonly string[]).includes(s));
    if (codes.length === 0 || codes.length > MAX_DANCES) {
      toast("error", `Isi 1-${MAX_DANCES} kode dansa yang valid`);
      return;
    }
    await updateCategory(actor, eventId, id, { dances: codes });
    toast("success", "Dansa diperbarui");
  };

  const doRename = async (id: string, old: string) => {
    const n = await modal.prompt({ title: "Ganti Nama Kategori", initial: old });
    if (!n?.trim()) return;
    await updateCategory(actor, eventId, id, { name: n.trim() });
    toast("success", "Nama kategori diubah");
  };

  const doDelete = async (id: string, cname: string) => {
    const ok = await modal.confirm({
      title: `Hapus kategori "${cname}"?`,
      message: "Otomatis ditolak bila kategori sudah punya suara juri.",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    try {
      await deleteCategory(actor, eventId, id, cname);
      toast("success", "Kategori dihapus");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doMerge = async () => {
    if (selected.size < 2) {
      toast("warn", "Pilih minimal 2 kategori untuk digabungkan");
      return;
    }
    const names = categories.filter((c) => selected.has(c.id)).map((c) => c.name);
    const ok = await modal.confirm({
      title: "Gabungkan kategori?",
      message: `${names.join(" + ")}\n\nAkan tampil sebagai SATU hasil dengan satu perolehan poin per peserta.`,
      confirmLabel: "Gabungkan",
    });
    if (!ok) return;
    try {
      await mergeCategories(actor, eventId, [...selected], names.join(" + "));
      setSelected(new Set());
      toast("success", "Kategori digabungkan");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const move = (id: string, dir: -1 | 1) =>
    reorderDocs(actor, eventId, ["events", eventId, "categories"], categories, id, dir, "kategori").catch((e) =>
      toast("error", e.message)
    );

  return (
    <div className="space-y-4">
      {/* Buat kategori */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Kategori Baru</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nama kategori, mis. Juara 1 Putra"
            className="min-w-[220px] flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
          />
          <button onClick={doCreate} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
            Buat
          </button>
        </div>
        <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-10">
          {DANCE_CODES.map((code) => {
            const on = newDances.includes(code);
            return (
              <button
                key={code}
                onClick={() => setNewDances((s) => (on ? s.filter((x) => x !== code) : s.length >= MAX_DANCES ? s : [...s, code]))}
                className={`rounded-xl border-2 px-2 py-2 text-center transition ${
                  on ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-slate-50 hover:border-slate-300"
                }`}
              >
                <div className={`font-mono text-sm font-extrabold ${on ? "text-brand-700" : "text-slate-700"}`}>{code}</div>
                <div className="text-[10px] font-bold uppercase text-slate-500">{danceName(code)}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Maks {MAX_DANCES} dansa. Dipilih: <b>{newDances.join(", ") || "—"}</b>. Nomor urut otomatis sesuai waktu dibuat.
        </p>
      </section>

      {/* Toolbar */}
      <section className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kategori..."
          className="min-w-[200px] flex-1 rounded-full border border-slate-300 px-4 py-2 text-sm font-medium outline-none focus:border-brand-600"
        />
        <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-700">{filtered.length} kategori</span>
        {selected.size > 0 && (
          <>
            <button onClick={doMerge} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-emerald-700">
              Gabungkan ({selected.size})
            </button>
            <button
              onClick={async () => {
                const ok = await modal.confirm({
                  title: `Hapus ${selected.size} kategori?`,
                  message: "Kategori dengan suara akan ditolak otomatis.",
                  danger: true,
                  confirmLabel: "Hapus",
                });
                if (!ok) return;
                for (const id of selected) {
                  const c = categories.find((x) => x.id === id);
                  if (c) {
                    try {
                      await deleteCategory(actor, eventId, id, c.name);
                    } catch (e) {
                      toast("error", (e as Error).message);
                    }
                  }
                }
                setSelected(new Set());
              }}
              className="rounded-lg bg-red-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-red-700"
            >
              Hapus ({selected.size})
            </button>
          </>
        )}
      </section>

      {/* Daftar */}
      <section className="space-y-2">
        {filtered.map((c) => {
          const twinCount = grouped.get(c.groupKey) ?? 1;
          return (
            <div
              key={c.id}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3.5 shadow-card ${
                selected.has(c.id) ? "border-red-300" : "border-slate-200"
              }`}
            >
              <div className="flex items-center gap-3">
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggleSelect(c.id)} className="h-4 w-4" />
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-xs font-extrabold text-slate-600">{c.order}</span>
                <div>
                  <div className="text-sm font-extrabold text-slate-900">
                    {c.name}
                    {twinCount > 1 && (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                        GABUNGAN ({twinCount})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">Dansa: {c.dances.join(", ")}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setActiveRound(actor, eventId, c.id, null).then(() => toast("success", `${c.name} diaktifkan`))}
                  className="rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-brand-700"
                >
                  Aktifkan
                </button>
                <button onClick={() => doRename(c.id, c.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Nama</button>
                <button onClick={() => doEditDances(c.id, c.dances, c.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Dansa</button>
                <button onClick={() => move(c.id, -1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↑</button>
                <button onClick={() => move(c.id, 1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↓</button>
                {twinCount > 1 && (
                  <button
                    onClick={() => unmergeCategory(actor, eventId, c.id, c.name).then(() => toast("success", "Gabungan diurai"))}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                  >
                    Urai
                  </button>
                )}
                <button onClick={() => doDelete(c.id, c.name)} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100">Hapus</button>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            {categories.length === 0 ? "Belum ada kategori. Buat di atas." : "Tidak ada kategori yang cocok dengan pencarian."}
          </div>
        )}
      </section>
    </div>
  );
}
