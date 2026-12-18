"use client";

import { useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { addJudge, updateJudge, setJudgePin, deleteJudge, reorderDocs, revokeSession, confirmSession } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import type { Timestamp } from "firebase/firestore";

function isOnline(lastSeen: Timestamp | undefined | null): boolean {
  if (!lastSeen) return false;
  const ms = (lastSeen as { toMillis?: () => number }).toMillis?.() ?? 0;
  return Date.now() - ms < 120_000;
}

export default function JudgesTab({ actor }: { actor: string }) {
  const { eventId, judges, sessions, activeCategory, activeRound, votes } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);

  const dances = activeCategory?.dances ?? [];
  const nextOrder = judges.length ? Math.max(...judges.map((j) => j.order)) + 1 : 1;

  const doAdd = async () => {
    if (!name.trim() || !pin.trim()) {
      toast("warn", "Isi nama dan PIN juri");
      return;
    }
    setBusy(true);
    try {
      await addJudge(actor, eventId, name, pin.trim(), nextOrder);
      setName("");
      setPin("");
      toast("success", `Juri "${name}" ditambahkan (nomor ${nextOrder})`);
    } catch (e) {
      toast("error", (e as Error).message);
    }
    setBusy(false);
  };

  const doPin = async (id: string, jname: string) => {
    const p = await modal.prompt({ title: `Ubah PIN — ${jname}`, message: "PIN 4-6 angka, dipakai juri untuk masuk.", initial: "" });
    if (!p) return;
    try {
      await setJudgePin(actor, eventId, id, p.trim());
      toast("success", "PIN diganti");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doDelete = async (id: string, jname: string) => {
    const ok = await modal.confirm({ title: `Hapus juri ${jname}?`, message: "Juri tidak bisa login lagi. Riwayat suara tetap tersimpan.", danger: true, confirmLabel: "Hapus" });
    if (!ok) return;
    try {
      await deleteJudge(actor, eventId, id, jname);
      toast("success", "Juri dihapus");
    } catch (e) {
      toast("error", (e as Error).message);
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

  return (
    <div className="space-y-4">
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
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">PIN</label>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              placeholder="1234"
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
            Tambah
          </button>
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

                {pendingConfirm && (
                  <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                    Juri baru menunggu konfirmasi
                  </div>
                )}

                {activeRound && dances.length > 0 && (
                  <div className="mt-2 text-xs font-semibold text-slate-600">
                    Kiriman ronde aktif: <b className="text-brand-700">{submitted}/{dances.length}</b> dansa {submitted === dances.length ? "✓" : ""}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button onClick={() => updateJudge(actor, eventId, j.id, { active: !j.active }).then(() => toast("success", j.active ? "Juri dinonaktifkan" : "Juri diaktifkan"))} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">
                    {j.active ? "Nonaktifkan" : "Aktifkan"}
                  </button>
                  <button onClick={() => doRename(j.id, j.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">
                    Nama
                  </button>
                  <button onClick={() => doPin(j.id, j.name)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">
                    PIN
                  </button>
                  <button onClick={() => doReorder(j.id, -1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↑</button>
                  <button onClick={() => doReorder(j.id, 1)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold hover:bg-slate-50">↓</button>
                  {session && pendingConfirm && (
                    <button onClick={() => confirmSession(actor, eventId, session.id, j.id).then(() => toast("success", "Sesi dikonfirmasi"))} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
                      Konfirmasi
                    </button>
                  )}
                  {session && (
                    <button onClick={() => revokeSession(actor, eventId, session.id, j.id).then(() => toast("success", "Sesi dicabut"))} className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">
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
      </section>
    </div>
  );
}
