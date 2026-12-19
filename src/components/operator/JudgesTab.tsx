"use client";

/**
 * Tab Juri (V2 bagian B.2 & J):
 * - Tambah satu juri ATAU "buat cepat N juri" (nama Juri 1..N, PIN bersama opsional).
 * - PIN opsional: bila event memakai mode tanpa PIN, juri login hanya dengan kode + nomor.
 * - Kategori tugas per juri (kosong = semua kategori) — divalidasi rules di server.
 * - Status aktif/nonaktif, online, sesi, jumlah kiriman pada ronde aktif.
 */
import { useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { addJudge, quickAddJudges, updateJudge, setJudgePin, deleteJudge, reorderDocs, revokeSession, confirmSession } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { Timestamp } from "firebase/firestore";

function isOnline(lastSeen: Timestamp | undefined | null): boolean {
  if (!lastSeen) return false;
  const ms = (lastSeen as { toMillis?: () => number }).toMillis?.() ?? 0;
  return Date.now() - ms < 120_000;
}

export default function JudgesTab({ actor }: { actor: string }) {
  const { eventId, judges, sessions, categories, activeCategory, activeRound, votes, event } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [quickCount, setQuickCount] = useState("");
  const [quickPin, setQuickPin] = useState("");
  const [busy, setBusy] = useState(false);

  const pinModeOn = event?.pinRequired === true;
  const dances = activeCategory?.dances ?? [];
  const nextOrder = judges.length ? Math.max(...judges.map((j) => j.order)) + 1 : 1;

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
      toast("success", `Juri "${name}" ditambahkan (nomor ${nextOrder})`);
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
      message: `Akan dibuat "Juri ${nextOrder}" s/d "Juri ${nextOrder + n - 1}"${quickPin.trim() ? ` dengan PIN bersama ${quickPin.trim()}` : " tanpa PIN"}. Nama bisa diubah per juri setelah ini.`,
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

  const doTasks = async (id: string, jname: string, current: string[]) => {
    if (categories.length === 0) {
      toast("warn", "Belum ada kategori");
      return;
    }
    const list = categories.map((c) => `${current.includes(c.id) ? "[x]" : "[ ]"} ${c.name}`).join("\n");
    const input = await modal.prompt({
      title: `Kategori Tugas — ${jname}`,
      message: `Salin nomor urut kategori yang BOLEH dinilai, pisah koma. Kosong = SEMUA kategori.\n\nDaftar:\n${list}`,
      initial: current.length > 0 ? categories.filter((c) => current.includes(c.id)).map((c) => c.order).join(",") : "",
    });
    if (input === null) return;
    const orders = input
      .split(/[,;\s]+/)
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n));
    const ids = orders.map((o) => categories.find((c) => c.order === o)?.id).filter(Boolean) as string[];
    if (input.trim() && ids.length !== orders.length) {
      toast("error", "Ada nomor kategori yang tidak dikenal");
      return;
    }
    try {
      await updateJudge(actor, eventId, id, { allowedCategories: ids });
      toast("success", ids.length === 0 ? "Juri ini boleh menilai SEMUA kategori" : `Tugas disimpan: ${ids.length} kategori`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doDelete = async (id: string, jname: string) => {
    const ok = await modal.confirm({ title: `Hapus juri ${jname}?`, message: "Juri tidak bisa login lagi. Riwayat suara tetap tersimpan.", danger: true, confirmLabel: "Hapus" });
    if (!ok) return;
    try {
      await deleteJudge(actor, eventId, id, jname);
      toast("success", "Juri dihapus");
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

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? id;

  return (
    <div className="space-y-4">
      {/* Mode PIN info */}
      <section className={`rounded-2xl border p-4 text-sm font-bold ${pinModeOn ? "border-amber-300 bg-amber-50 text-amber-800" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}>
        {pinModeOn
          ? "Mode PIN AKTIF: juri wajib memasukkan PIN setelah memilih nomor juri. Ubah di tab Sesi bila ingin mode tanpa PIN."
          : "Mode TANPA PIN: juri cukup kode lomba + memilih nomor juri + MASUK. Aktifkan PIN di tab Sesi bila perlu pengamanan tambahan."}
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
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-sm font-extrabold">{nextOrder}</div>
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

      {/* Daftar juri */}
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[...judges]
          .sort((a, b) => a.order - b.order)
          .map((j) => {
            const online = isOnline(j.lastSeen);
            const session = sessions.find((s) => s.judgeId === j.id);
            const submitted = submittedByJudge(j.id);
            const pendingConfirm = session && session.confirmed !== true;
            const tasks = Array.isArray(j.allowedCategories) ? j.allowedCategories : [];
            return (
              <div
                key={j.id}
                className={`rounded-2xl border bg-white p-4 shadow-card ${j.active ? "border-blue-200" : "border-slate-200 opacity-70"}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-100 text-sm font-extrabold text-brand-700">#{j.order}</span>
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
                    <span className="text-brand-700">{tasks.map(catName).join(", ")}</span>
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
                  <button onClick={() => doTasks(j.id, j.name, tasks)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Tugas</button>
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
    </div>
  );
}
