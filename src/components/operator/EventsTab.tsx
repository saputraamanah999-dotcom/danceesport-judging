"use client";

/**
 * Tab Sesi / Event (V2 bagian C & J & K):
 * - Identitas event: nama, kode lomba, tanggal, lokasi, deskripsi.
 * - Status event 5 tahap: Draft / Persiapan / Berlangsung / Selesai / Dipublikasikan.
 *   Status selalu dari listener Firestore — tombol menampilkan loading & konfirmasi.
 * - Mode PIN juri (opsional, on/off) — dipakai halaman login juri.
 */
import { useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { updateEvent, updateEventCode } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { EVENT_STATUSES, eventStatusLabel, type EventStatus, type WithId } from "@/lib/types";
import { friendlyError } from "@/lib/errors";
import type { EventDoc } from "@/lib/types";

interface Props {
  actor: string;
  eventId: string;
  event: WithId<EventDoc>;
  onDelete: () => Promise<void>;
}

export default function EventsTab({ actor, eventId, event, onDelete }: Props) {
  const { judges, categories, participants, rounds, sessions, eventDances } = useEventData();
  const modal = useModal();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [date, setDate] = useState(event.date ?? "");
  const [location, setLocation] = useState(event.location ?? "");
  const [description, setDescription] = useState(event.description ?? "");

  const doPatch = async (key: string, patch: Parameters<typeof updateEvent>[2], successMsg: string) => {
    setBusy(key);
    try {
      await updateEvent(actor, eventId, patch);
      toast("success", successMsg);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(null);
  };

  const doRename = async () => {
    const name = await modal.prompt({ title: "Ganti Nama Event", initial: event.name });
    if (!name?.trim()) return;
    await doPatch("name", { name: name.trim() }, "Nama event diubah");
  };

  const doSetCode = async () => {
    const code = await modal.prompt({
      title: "Ganti Kode Lomba",
      message: "Kode dipakai juri untuk login (3-24, huruf besar/angka/-/_).",
      initial: event.code,
    });
    if (!code?.trim()) return;
    setBusy("code");
    try {
      await updateEventCode(actor, eventId, code);
      toast("success", "Kode lomba diubah");
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(null);
  };

  const doSetStatus = async (s: EventStatus) => {
    if (s === event.status) return;
    setBusy(`status-${s}`);
    try {
      await updateEvent(actor, eventId, { status: s });
      toast("success", `Status event: ${eventStatusLabel(s)}`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(null);
  };

  const doSaveInfo = async () => {
    await doPatch("info", { date: date.trim(), location: location.trim(), description: description.trim() }, "Info event tersimpan");
  };

  const doTogglePin = async () => {
    const next = !(event.pinRequired === true);
    const ok = await modal.confirm({
      title: next ? "Aktifkan mode PIN juri?" : "Matikan mode PIN juri?",
      message: next
        ? "Juri wajib memasukkan PIN setelah memilih nomor juri. Pastikan PIN tiap juri sudah diatur di tab Juri."
        : "Juri cukup kode lomba + nomor juri (tanpa PIN). PIN yang sudah diatur tetap tersimpan dan berlaku lagi bila mode diaktifkan kembali.",
      confirmLabel: next ? "Aktifkan PIN" : "Matikan PIN",
    });
    if (!ok) return;
    await doPatch("pin", { pinRequired: next }, next ? "Mode PIN diaktifkan" : "Mode PIN dimatikan");
  };

  const doDeleteEvent = async () => {
    await onDelete();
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
              Status: <b className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-extrabold text-brand-700">{eventStatusLabel(event.status)}</b>
              {" · "}
              Mode: <b>{event.pinRequired ? "PIN juri" : "Tanpa PIN"}</b>
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Aktif: {activeCat ? activeCat.name : "—"}
              {activeRound ? ` · Ronde ${activeRound.index} ${activeRound.type} (${activeRound.status})` : ""}
              {event.date ? ` · ${event.date}` : ""}
              {event.location ? ` · ${event.location}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={doRename} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">Ganti Nama</button>
            <button onClick={doSetCode} disabled={busy === "code"} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50 disabled:opacity-50">
              {busy === "code" ? "Menyimpan..." : "Ganti Kode"}
            </button>
            <button onClick={doTogglePin} disabled={busy === "pin"} className={`rounded-lg px-3 py-2 text-xs font-extrabold text-white disabled:opacity-50 ${event.pinRequired ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"}`}>
              {busy === "pin" ? "Menyimpan..." : event.pinRequired ? "Matikan PIN" : "Aktifkan PIN"}
            </button>
            <button onClick={doDeleteEvent} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100">
              Hapus Event
            </button>
          </div>
        </div>

        {/* Status event */}
        <div className="mt-4 border-t border-slate-100 pt-3">
          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Status event</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {EVENT_STATUSES.map((s) => {
              const current = event.status === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => doSetStatus(s.id)}
                  disabled={current || busy === `status-${s.id}`}
                  className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition disabled:opacity-90 ${
                    current
                      ? "bg-brand-600 text-white shadow"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {current ? `${s.label} ✓` : busy === `status-${s.id}` ? "Menyimpan..." : s.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">Status tersimpan di Firebase — semua perangkat (tablet juri & layar publik) otomatis mengikuti.</p>
        </div>
      </section>

      {/* Info event */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Info Event (untuk laporan cetak & layar publik)</h2>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <input
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder="Tanggal, mis. 25 Desember 2026"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600"
          />
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Lokasi, mis. GOR Imanuel Semarang"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Deskripsi singkat"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600"
          />
        </div>
        <button onClick={doSaveInfo} disabled={busy === "info"} className="mt-3 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy === "info" ? "Menyimpan..." : "Simpan Info"}
        </button>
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

      {eventDances.length > 0 && (
        <p className="text-xs text-slate-500">
          Master dance event: {eventDances.map((d) => `${d.code}${d.active === false ? " (nonaktif)" : ""}`).join(", ")} — kelola di tab Kategori → Master Dance.
        </p>
      )}

      <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-relaxed text-blue-900">
        <b>Alur kerja yang disarankan:</b> tambah juri (mode PIN di sini) → <b>Impor Kategori dari Katalog</b> di tab Kategori → pilih kategori aktif → impor/tambah peserta → buka ronde Penyisihan di tab Ronde &amp; Eliminasi → pantau tab Monitor → tutup ronde &amp; jalankan eliminasi → Hasil &amp; Rekap (cetak/ekspor/publikasi).
      </section>
    </div>
  );
}
