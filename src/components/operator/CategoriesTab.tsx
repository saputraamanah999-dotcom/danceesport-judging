"use client";

/**
 * Tab Kategori (V2 bagian D & E & J):
 * - Buat kategori + pilih dance (dari master dance per event).
 * - IMPOR DARI KATALOG: seluruh 116 baris dokumen "nama kategori.doc" — pencarian,
 *   pilih sebagian/semua, idempoten (kategori yang sudah ada dilewati).
 * - Master dance per event: aktif/nonaktif, ganti nama, urutan, tambah, hapus.
 * - Cari & filter, pilih banyak, hapus massal, gabung/urai, aktifkan kategori
 *   (status realtime dari Supabase, bukan teks lokal).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import {
  createCategory,
  updateCategory,
  deleteCategory,
  reorderDocs,
  moveDocTo,
  mergeCategories,
  unmergeCategory,
  activateCategoryLive,
  setCategoryActive,
  importCategoriesFromCatalog,
  addEventDance,
  updateEventDance,
  deleteEventDance,
  reorderEventDances,
} from "@/lib/operatorActions";
import { MAX_DANCES, isValidCustomDanceCode } from "@/lib/dances";
import { CATEGORY_CATALOG_GROUPS, CATEGORY_CATALOG_ROW_COUNT, type CatalogGroup } from "@/lib/categoryCatalog";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { CategoryDoc, DanceDoc, WithId } from "@/lib/types";

export default function CategoriesTab({ actor }: { actor: string }) {
  const { eventId, categories, event, eventDances, activeCategory, refreshAll } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"semua" | "aktif" | "nonaktif">("semua");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newDances, setNewDances] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // Kode dance yang tersedia = master dance event yang AKTIF (fallback: dance kategori mana pun)
  const availableDances = useMemo(() => {
    if (eventDances.length > 0) {
      const active = eventDances.filter((d) => d.active !== false);
      return active.length > 0 ? active : eventDances;
    }
    const set = new Set<string>();
    categories.forEach((c) => c.dances.forEach((d) => set.add(d)));
    return [...set].map((code) => ({ id: code, code, name: code, active: true, order: 0 }) as WithDanceId);
  }, [eventDances, categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories.filter((c) => {
      if (q && !c.name.toLowerCase().includes(q) && !c.dances.join(",").toLowerCase().includes(q)) return false;
      if (filter === "aktif" && c.active === false) return false;
      if (filter === "nonaktif" && c.active !== false) return false;
      return true;
    });
  }, [categories, search, filter]);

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
    if (!newName.trim() || newDances.length === 0) {
      toast("warn", "Isi nama kategori dan pilih minimal satu dance");
      return;
    }
    setBusyId("new");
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
        setBusyId(null);
        return;
      }
      if (res.ok) {
        toast("success", "Kategori dibuat");
        setNewName("");
        setNewDances([]);
      }
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const doEditDances = async (id: string, current: string[], cname: string) => {
    const codes = availableDances.map((d) => d.code);
    const input = await modal.prompt({
      title: `Atur Dance — ${cname}`,
      message: `Kode dance dipisah koma (maks ${MAX_DANCES}).\nKode tersedia: ${codes.join(", ")}`,
      initial: current.join(","),
    });
    if (!input) return;
    const valid = new Set(codes);
    const list = input
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => valid.has(s));
    if (list.length === 0 || list.length > MAX_DANCES) {
      toast("error", `Isi 1-${MAX_DANCES} kode dance yang valid`);
      return;
    }
    setBusyId(id);
    try {
      await updateCategory(actor, eventId, id, { dances: list });
      toast("success", "Dance diperbarui");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const doRename = async (id: string, old: string) => {
    const n = await modal.prompt({ title: "Ganti Nama Kategori", initial: old });
    if (!n?.trim()) return;
    setBusyId(id);
    try {
      await updateCategory(actor, eventId, id, { name: n.trim() });
      toast("success", "Nama kategori diubah");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const doDelete = async (id: string, cname: string) => {
    const ok = await modal.confirm({
      title: `Hapus kategori "${cname}"?`,
      message: "Otomatis ditolak bila kategori sudah punya suara juri (riwayat kompetisi tetap aman).",
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    setBusyId(id);
    try {
      await deleteCategory(actor, eventId, id, cname);
      setSelected((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      toast("success", "Kategori dihapus");
      void refreshAll();
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const doDeleteSelected = async () => {
    const ok = await modal.confirm({
      title: `Hapus ${selected.size} kategori terpilih?`,
      message: "Kategori dengan suara juri akan ditolak otomatis. Konfirmasi setiap penolakan tampil sebagai pesan.",
      danger: true,
      confirmLabel: "Hapus Semua",
    });
    if (!ok) return;
    setBusyId("__bulk");
    let deleted = 0;
    let rejected = 0;
    for (const id of selected) {
      const c = categories.find((x) => x.id === id);
      if (!c) continue;
      try {
        await deleteCategory(actor, eventId, id, c.name);
        deleted += 1;
      } catch {
        rejected += 1;
      }
    }
    setSelected(new Set());
    setBusyId(null);
    toast(rejected ? "warn" : "success", `${deleted} dihapus${rejected ? `, ${rejected} ditolak (sudah ada suara)` : ""}`);
  
    void refreshAll();
  };

  const doActivate = async (id: string, cname: string) => {
    setBusyId(id);
    try {
      await activateCategoryLive(actor, eventId, id, cname);
      toast("success", `${cname} GO-LIVE — ronde dibuka & semua juri langsung bisa menilai`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const doToggleActive = async (id: string, cname: string, active: boolean) => {
    setBusyId(id);
    try {
      await setCategoryActive(actor, eventId, id, !active);
      toast("success", `${cname} ${!active ? "diaktifkan" : "dinonaktifkan"}`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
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
    setBusyId("__bulk");
    try {
      await mergeCategories(actor, eventId, [...selected], names.join(" + "));
      setSelected(new Set());
      toast("success", "Kategori digabungkan");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusyId(null);
  };

  const move = (id: string, dir: -1 | 1) =>
    reorderDocs(actor, eventId, ["events", eventId, "categories"], categories, id, dir, "kategori").catch((e) =>
      toast("error", e.message)
    );

  // ---- V3.1: geser-drag urutan kategori — PENCET LAMA (~0,35 dtk) lalu geser ke posisi tujuan ----
  // Bekerja dengan jari (HP/tablet) dan mouse. Urutan otomatis tersimpan real-time ke Supabase.
  const catList = useMemo(() => [...categories].sort((a, b) => a.order - b.order), [categories]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{ id: string; before: boolean } | null>(null);
  const pressRef = useRef<{ id: string; pointerId: number; el: HTMLDivElement; x: number; y: number; hold: boolean } | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragOverRef = useRef<{ id: string; before: boolean } | null>(null);
  const stopScrollRef = useRef<((e: TouchEvent) => void) | null>(null);

  const clearHold = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };
  const stopScrollBlock = () => {
    if (stopScrollRef.current) {
      document.removeEventListener("touchmove", stopScrollRef.current);
      stopScrollRef.current = null;
    }
  };
  useEffect(() => () => {
    clearHold();
    stopScrollBlock();
  }, []);

  const onCardPointerDown = (e: React.PointerEvent<HTMLDivElement>, id: string) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, a, label")) return; // tombol/checkbox tetap berfungsi normal
    pressRef.current = { id, pointerId: e.pointerId, el: e.currentTarget, x: e.clientX, y: e.clientY, hold: false };
    clearHold();
    holdTimerRef.current = setTimeout(() => {
      const p = pressRef.current;
      if (!p) return;
      p.hold = true;
      try {
        p.el.setPointerCapture(p.pointerId);
      } catch {
        /* tanpa capture pun drag tetap bekerja selama jari di atas kartu */
      }
      stopScrollRef.current = (ev: TouchEvent) => ev.preventDefault();
      document.addEventListener("touchmove", stopScrollRef.current, { passive: false });
      dragOverRef.current = null;
      setDragId(id);
      navigator.vibrate?.(40);
    }, 350);
  };

  const onCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pressRef.current;
    if (!p) return;
    if (!p.hold) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) clearHold(); // bergeser sebelum lama = batalkan (scroll normal)
      return;
    }
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-catid]") as HTMLElement | null;
    const tid = hit?.getAttribute("data-catid") ?? null;
    if (!tid || tid === dragId) {
      dragOverRef.current = null;
      setDragOver(null);
      return;
    }
    const rect = hit!.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    dragOverRef.current = { id: tid, before };
    setDragOver({ id: tid, before });
  };

  const endDrag = (commit: boolean) => {
    clearHold();
    stopScrollBlock();
    pressRef.current = null;
    const dragging = dragId;
    const over = dragOverRef.current;
    dragOverRef.current = null;
    setDragOver(null);
    setDragId(null);
    if (!dragging || !commit || !over) return;
    const fromIdx = catList.findIndex((c) => c.id === dragging);
    const tIdx = catList.findIndex((c) => c.id === over.id);
    if (fromIdx < 0 || tIdx < 0 || fromIdx === tIdx) return;
    const afterRemoval = fromIdx < tIdx ? tIdx - 1 : tIdx;
    moveCategoryTo(dragging, over.before ? afterRemoval : afterRemoval + 1);
  };

  const moveCategoryTo = (id: string, targetIndex: number) => {
    moveDocTo(actor, eventId, ["events", eventId, "categories"], catList, id, targetIndex, "Kategori")
      .then(() => toast("success", "Urutan kategori tersimpan"))
      .catch((e) => toast("error", (e as Error).message));
  };

  const doMoveTo = async (c: WithId<CategoryDoc>) => {
    const v = await modal.prompt({
      title: `Pindah “${c.name}”`,
      message: `Nomor posisi tujuan (1-${catList.length}). Kategori lain menyesuaikan otomatis.`,
      initial: String(c.order + 1),
      confirmLabel: "Pindahkan",
    });
    if (v == null) return;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 1 || n > catList.length) {
      toast("warn", `Isi angka 1-${catList.length}`);
      return;
    }
    moveCategoryTo(c.id, n - 1);
  };

  return (
    <div className="space-y-4">
      <ImportPanel open={importOpen} onClose={() => setImportOpen(false)} actor={actor} />

      {/* Buat kategori */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-slate-900">Kategori Baru</h2>
          <button
            onClick={() => setImportOpen(true)}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700"
          >
            Impor dari Katalog ({CATEGORY_CATALOG_ROW_COUNT} baris)
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nama kategori, mis. Solo Amateur"
            className="min-w-[220px] flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
          />
          <button
            onClick={doCreate}
            disabled={busyId === "new"}
            className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busyId === "new" ? "Menyimpan..." : "Buat"}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {availableDances.map((d) => {
            const on = newDances.includes(d.code);
            return (
              <button
                key={d.code}
                onClick={() => setNewDances((s) => (on ? s.filter((x) => x !== d.code) : s.length >= MAX_DANCES ? s : [...s, d.code]))}
                className={`rounded-xl border-2 px-3 py-2 text-center transition ${
                  on ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-slate-50 hover:border-slate-300"
                }`}
              >
                <div className={`font-mono text-sm font-extrabold ${on ? "text-brand-700" : "text-slate-700"}`}>{d.code}</div>
                <div className="text-[10px] font-bold uppercase text-slate-500">{d.name}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Maks {MAX_DANCES} dance per kategori. Dipilih: <b>{newDances.join(", ") || "—"}</b>. Nomor urut otomatis sesuai waktu dibuat.
        </p>
      </section>

      <DanceMaster actor={actor} />

      {/* Toolbar */}
      <section className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kategori atau kode dance..."
          className="min-w-[200px] flex-1 rounded-full border border-slate-300 px-4 py-2 text-sm font-medium outline-none focus:border-brand-600"
        />
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none">
          <option value="semua">Semua status</option>
          <option value="aktif">Aktif saja</option>
          <option value="nonaktif">Nonaktif saja</option>
        </select>
        <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-700">{filtered.length} kategori</span>
        {categories.length > 0 && (
          <button
            onClick={() => setSelected(selected.size === filtered.length ? new Set() : new Set(filtered.map((c) => c.id)))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50"
          >
            {selected.size === filtered.length && filtered.length > 0 ? "Batal pilih semua" : "Pilih semua"}
          </button>
        )}
        {selected.size > 0 && (
          <>
            <button onClick={doMerge} disabled={busyId === "__bulk"} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50">
              Gabungkan ({selected.size})
            </button>
            <button
              onClick={doDeleteSelected}
              disabled={busyId === "__bulk"}
              className="rounded-lg bg-red-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busyId === "__bulk" ? "Menghapus..." : `Hapus (${selected.size})`}
            </button>
          </>
        )}
      </section>

      {/* Daftar */}
      <section className="space-y-2">
        <p className="px-1 text-xs font-semibold text-slate-500">
          💡 Pencet <b>lama</b> kartu (~setengah detik) lalu <b>geser</b> ke posisi tujuan — urutan langsung tersimpan real-time. Bisa juga pakai tombol ↑ ↓ atau ⇅ Posisi.
        </p>
        {filtered.map((c) => {
          const twinCount = grouped.get(c.groupKey) ?? 1;
          const isActiveCat = event?.activeCategoryId === c.id;
          const catOn = c.active !== false;
          return (
            <div
              key={c.id}
              data-catid={c.id}
              onPointerDown={(e) => onCardPointerDown(e, c.id)}
              onPointerMove={onCardPointerMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              onContextMenu={(e) => {
                if (dragId || pressRef.current) e.preventDefault();
              }}
              className={`flex select-none flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3.5 shadow-card transition-[border-width,opacity] ${
                dragId === c.id
                  ? "relative z-10 border-brand-500 opacity-70 ring-2 ring-brand-400"
                  : selected.has(c.id)
                    ? "border-red-300"
                    : isActiveCat
                      ? "border-brand-400 ring-2 ring-brand-100"
                      : "border-slate-200"
              } ${dragOver && dragOver.id === c.id ? (dragOver.before ? "border-t-4 border-t-brand-600" : "border-b-4 border-b-brand-600") : ""}`}
            >
              <div className="flex items-center gap-3">
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggleSelect(c.id)} className="h-4 w-4" />
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-xs font-extrabold text-slate-600">{c.order}</span>
                <div>
                  <div className="text-sm font-extrabold text-slate-900">
                    {c.name}
                    {isActiveCat && (
                      <span className="ml-2 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-extrabold text-white">AKTIF</span>
                    )}
                    {!catOn && (
                      <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-extrabold text-slate-500">NONAKTIF</span>
                    )}
                    {twinCount > 1 && (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                        GABUNGAN ({twinCount})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {(!c.dances || c.dances.length === 0) ? (
                      <span className="font-bold text-amber-700">⚠ Belum ada dansa — tekan tombol Dance untuk memilih</span>
                    ) : (
                      <>Dance: {c.dances.join(", ")}{c.sourceLines && c.sourceLines.length > 0 ? ` · baris katalog ${c.sourceLines[0]}${c.sourceLines.length > 1 ? `-${c.sourceLines[c.sourceLines.length - 1]}` : ""}` : ""}</>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => doActivate(c.id, c.name)}
                  disabled={busyId === c.id || isActiveCat}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-extrabold text-white hover:bg-brand-700 disabled:opacity-60 ${
                    isActiveCat ? "bg-brand-700" : "bg-brand-600"
                  }`}
                >
                  {busyId === c.id ? "Menyimpan..." : isActiveCat ? "Aktif ✓" : "Aktifkan"}
                </button>
                <button
                  onClick={() => doToggleActive(c.id, c.name, catOn)}
                  disabled={busyId === c.id}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50 disabled:opacity-50"
                >
                  {catOn ? "Nonaktifkan" : "Nyala-kan"}
                </button>
                <button onClick={() => doRename(c.id, c.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Nama</button>
                <button onClick={() => doEditDances(c.id, c.dances, c.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Dance</button>
                <button onClick={() => move(c.id, -1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↑</button>
                <button onClick={() => move(c.id, 1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↓</button>
                <button onClick={() => doMoveTo(c)} className="rounded-lg border border-brand-300 bg-brand-50 px-2.5 py-1.5 text-xs font-bold text-brand-700 hover:bg-brand-100">⇅ Posisi</button>
                {twinCount > 1 && (
                  <button
                    onClick={() => unmergeCategory(actor, eventId, c.id, c.name).then(() => toast("success", "Gabungan diurai")).catch((e) => toast("error", e.message))}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                  >
                    Urai
                  </button>
                )}
                <button onClick={() => doDelete(c.id, c.name)} disabled={busyId === c.id} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50">Hapus</button>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            {categories.length === 0
              ? "Belum ada kategori. Buat manual di atas, atau klik “Impor dari Katalog” untuk memuat seluruh 116 baris dokumen resmi (= 38 kategori lengkap dengan dance-nya)."
              : "Tidak ada kategori yang cocok dengan pencarian/filter."}
          </div>
        )}
      </section>
      {dragId && (
        <div className="pointer-events-none fixed inset-x-3 bottom-4 z-50 mx-auto w-fit rounded-full bg-brand-600 px-4 py-2 text-center text-xs font-extrabold text-white shadow-lg">
          Mode geser aktif — lepaskan jari di posisi tujuan, urutan otomatis tersimpan
        </div>
      )}
    </div>
  );
}

type WithDanceId = { id: string; code: string; name: string; active: boolean; order: number };

// ---------------------------------------------------------------------------
// Impor dari katalog (modal)
// ---------------------------------------------------------------------------

function ImportPanel({ open, onClose, actor }: { open: boolean; onClose: () => void; actor: string }) {
  const { eventId, categories } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const existingNames = useMemo(() => new Set(categories.map((c) => c.name)), [categories]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CATEGORY_CATALOG_GROUPS.filter((g) => !q || g.name.toLowerCase().includes(q) || g.dances.join(",").toLowerCase().includes(q));
  }, [search]);

  if (!open) return null;

  const doImport = async () => {
    const targets = picked.size > 0 ? CATEGORY_CATALOG_GROUPS.filter((g) => picked.has(g.name)) : CATEGORY_CATALOG_GROUPS;
    const rows = targets.flatMap((g: CatalogGroup) => g.lines.map((line) => ({ line, name: g.name, dances: g.dances })));
    if (rows.length === 0) {
      toast("warn", "Tidak ada kategori yang dipilih");
      return;
    }
    const ok = await modal.confirm({
      title: "Impor kategori?",
      message: `Impor ${targets.length} kategori (${rows.length} baris katalog)?\nKategori yang sudah ada dilewati (tidak ditimpa).`,
      confirmLabel: "Impor",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await importCategoriesFromCatalog(actor, eventId, rows);
      toast("success", `Impor selesai: ${res.added} ditambahkan, ${res.skipped} dilewati (sudah ada)`);
      setPicked(new Set());
      onClose();
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">Impor Kategori dari Katalog</h3>
            <p className="mt-1 text-xs text-slate-500">
              {CATEGORY_CATALOG_ROW_COUNT} baris resmi dari dokumen &quot;nama kategori&quot; ({CATEGORY_CATALOG_GROUPS.length} kelompok kategori).
              Kategori yang sudah ada dilewati otomatis (tidak menimpa). Ejaan asli dipertahankan; nama bisa diperbaiki setelah impor.
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-200">Tutup</button>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kategori (mis. Solo Amateur, Syllabus, FFA)..."
          className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
        />
        <div className="mt-2 flex gap-2">
          <button onClick={() => setPicked(new Set(list.map((g) => g.name)))} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold hover:bg-slate-50">
            Pilih semua hasil cari
          </button>
          <button onClick={() => setPicked(new Set())} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold hover:bg-slate-50">
            Kosongkan pilihan
          </button>
          <span className="self-center text-xs font-bold text-slate-500">
            {picked.size > 0 ? `${picked.size} dipilih` : "tanpa pilihan = impor semua hasil cari"}
          </span>
        </div>
        <div className="mt-3 flex-1 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
          {list.map((g) => {
            const exists = existingNames.has(g.name);
            const on = picked.has(g.name);
            return (
              <label
                key={g.name}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
                  exists ? "border-slate-100 bg-slate-50 opacity-60" : on ? "border-emerald-400 bg-emerald-50" : "border-slate-200"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setPicked((s) => {
                        const n = new Set(s);
                        if (n.has(g.name)) n.delete(g.name);
                        else n.add(g.name);
                        return n;
                      })
                    }
                    className="h-4 w-4"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-bold text-slate-800">{g.name}</span>
                    <span className="block text-[10px] font-semibold text-slate-500">
                      Dance: {g.dances.join(", ")} · {g.lines.length} baris{g.lines.length > 1 ? ` (${g.lines[0]}-${g.lines[g.lines.length - 1]})` : ""}
                    </span>
                  </span>
                </span>
                {exists && <span className="flex-none rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-extrabold text-slate-500">SUDAH ADA</span>}
              </label>
            );
          })}
          {list.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Tidak ada yang cocok.</p>}
        </div>
        <button
          onClick={doImport}
          disabled={busy}
          className="mt-3 w-full rounded-xl bg-emerald-600 py-3 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy ? "Mengimpor..." : picked.size > 0 ? `Impor ${picked.size} Kategori Terpilih` : `Impor Semua (${list.length} pada tampilan ini)`}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Master dance per event (V2 bagian E)
// ---------------------------------------------------------------------------

function DanceMaster({ actor }: { actor: string }) {
  const { eventId, eventDances, categories } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newNameDance, setNewNameDance] = useState("");
  const [busy, setBusy] = useState(false);

  const usageCount = (code: string) => categories.filter((c) => c.dances.includes(code)).length;

  const doAdd = async () => {
    if (!newCode.trim()) return toast("warn", "Isi kode dance");
    setBusy(true);
    try {
      const order = eventDances.length ? Math.max(...eventDances.map((d) => d.order)) + 1 : 1;
      await addEventDance(actor, eventId, newCode, newNameDance || newCode, order, true);
      setNewCode("");
      setNewNameDance("");
      toast("success", "Dance baru ditambahkan");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  const doRename = async (d: DanceDoc) => {
    const n = await modal.prompt({ title: `Ganti Nama Dance ${d.code}`, initial: d.name });
    if (!n?.trim()) return;
    try {
      await updateEventDance(actor, eventId, d.code, { name: n.trim() });
      toast("success", "Nama dance diubah");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between text-left">
        <h2 className="text-base font-extrabold text-slate-900">Master Dance ({eventDances.length})</h2>
        <span className="text-xs font-bold text-brand-700">{open ? "Sembunyikan ▲" : "Kelola ▼"}</span>
      </button>
      <p className="mt-1 text-xs text-slate-500">
        Dance aktif dipakai saat membuat/mengubah kategori & tampil di tablet juri. Nonaktif = disembunyikan, data lama tetap aman.
      </p>
      {open && (
        <div className="mt-3 space-y-2">
          {eventDances.map((d, i) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5">
              <div className="flex items-center gap-2">
                <span className={`grid h-8 w-8 place-items-center rounded-lg font-mono text-xs font-extrabold ${d.active !== false ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-400"}`}>
                  {d.code}
                </span>
                <div>
                  <div className="text-sm font-bold text-slate-800">{d.name}</div>
                  <div className="text-[10px] font-semibold text-slate-500">
                    dipakai {usageCount(d.code)} kategori {d.custom ? "· dance kustom" : ""}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => updateEventDance(actor, eventId, d.code, { active: d.active === false }).then(() => toast("success", d.active === false ? "Dance diaktifkan" : "Dance dinonaktifkan")).catch((e) => toast("error", e.message))}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50"
                >
                  {d.active !== false ? "Nonaktifkan" : "Aktifkan"}
                </button>
                <button onClick={() => doRename(d)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Nama</button>
                <button
                  onClick={() => reorderEventDances(actor, eventId, eventDances, d.id, -1).catch((e) => toast("error", e.message))}
                  disabled={i === 0}
                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50 disabled:opacity-40"
                >
                  ↑
                </button>
                <button
                  onClick={() => reorderEventDances(actor, eventId, eventDances, d.id, 1).catch((e) => toast("error", e.message))}
                  disabled={i === eventDances.length - 1}
                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50 disabled:opacity-40"
                >
                  ↓
                </button>
                <button
                  onClick={async () => {
                    const ok = await modal.confirm({ title: `Hapus dance ${d.code}?`, message: "Ditolak bila masih dipakai kategori.", danger: true, confirmLabel: "Hapus" });
                    if (!ok) return;
                    try {
                      await deleteEventDance(actor, eventId, d.code, usageCount(d.code));
                      toast("success", "Dance dihapus");
                    } catch (e) {
                      toast("error", friendlyError(e));
                    }
                  }}
                  className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
                >
                  Hapus
                </button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
            <div className="w-24">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Kode</label>
              <input
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
                placeholder="mis. BAI"
                className={`w-full rounded-xl border px-3 py-2 text-sm font-mono font-bold outline-none ${newCode && !isValidCustomDanceCode(newCode) ? "border-red-400" : "border-slate-300"}`}
              />
            </div>
            <div className="min-w-[180px] flex-1">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Nama tampilan</label>
              <input
                value={newNameDance}
                onChange={(e) => setNewNameDance(e.target.value)}
                placeholder="mis. Bachata"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium outline-none focus:border-brand-600"
              />
            </div>
            <button onClick={doAdd} disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
              Tambah Dance
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
