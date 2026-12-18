"use client";

import { useEventData } from "@/lib/eventContext";
import { updateEvent } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import type { EventDoc, WithId } from "@/lib/types";

interface Props {
  actor: string;
  eventId: string;
  event: WithId<EventDoc>;
  onDelete: () => Promise<void>;
  onSetStatus: (s: "persiapan" | "berlangsung" | "selesai") => Promise<void>;
}

export default function EventsTab({ actor, eventId, event, onDelete, onSetStatus }: Props) {
  const { judges, categories, participants, rounds, sessions } = useEventData();
  const modal = useModal();
  const toast = useToast();

  const doRename = async () => {
    const name = await modal.prompt({ title: "Ganti Nama Event", initial: event.name });
    if (!name?.trim()) return;
    await updateEvent(actor, eventId, { name: name.trim() });
    toast("success", "Nama event diubah");
  };

  const doSetCode = async () => {
    const code = await modal.prompt({
      title: "Ganti Kode Lomba",
      message: "Kode dipakai juri untuk login (3-24, huruf besar/angka).",
      initial: event.code,
    });
    if (!code?.trim()) return;
    try {
      await updateEvent(actor, eventId, { name: event.name, status: event.status });
      // kode diubah lewat patch tambahan
      const { getDb } = await import("@/lib/firebase");
      const { doc, updateDoc } = await import("firebase/firestore");
      await updateDoc(doc(getDb(), "events", eventId), { code: code.trim().toUpperCase() });
      toast("success", "Kode lomba diubah");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const activeRound = rounds.find((r) => r.id === event.activeRoundId);
  const activeCat = categories.find((c) => c.id === event.activeCategoryId);

  const activeCount = participants.filter((p) => p.status === "active").length;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{event.name}</h2>
            <p className="text-sm text-slate-500">
              Kode lomba: <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-brand-700">{event.code}</span>
              {" · "}
              Status: <b>{event.status}</b>
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Aktif: {activeCat ? `${activeCat.name}` : "—"}
              {activeRound ? ` · Ronde ${activeRound.index} ${activeRound.type} (${activeRound.status})` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={doRename} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">
              Ganti Nama
            </button>
            <button onClick={doSetCode} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">
              Ganti Kode
            </button>
            {event.status !== "berlangsung" && (
              <button onClick={() => onSetStatus("berlangsung")} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                Mulai Lomba
              </button>
            )}
            {event.status !== "selesai" && (
              <button onClick={() => onSetStatus("selesai")} className="rounded-lg bg-slate-600 px-3 py-2 text-xs font-bold text-white hover:bg-slate-700">
                Tutup Event
              </button>
            )}
            <button onClick={onDelete} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100">
              Hapus Event
            </button>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: "Juri", value: judges.length },
          { label: "Kategori", value: categories.length },
          { label: "Peserta (aktif)", value: activeCount },
          { label: "Ronde", value: rounds.length },
          { label: "Sesi perangkat juri", value: sessions.length },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{k.label}</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900">{k.value}</div>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-relaxed text-blue-900">
        <b>Alur kerja yang disarankan:</b> tambah juri (atur PIN) → buat kategori + dansa → impor peserta → buka ronde Penyisihan → pantau tab Monitor → tutup ronde & jalankan eliminasi di tab Ronde &amp; Eliminasi → lihat Hasil &amp; Rekap → Publikasi ke layar publik.
      </section>
    </div>
  );
}
