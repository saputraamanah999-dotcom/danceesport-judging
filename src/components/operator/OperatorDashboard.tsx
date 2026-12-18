"use client";

/**
 * Dashboard operator: pilih/buat event, lalu tab kerja.
 * Semua tab membaca data realtime dari EventProvider (onSnapshot per collection).
 */
import { useEffect, useMemo, useState } from "react";
import { collection, orderBy, query } from "firebase/firestore";
import Link from "next/link";
import { getAuthClient, getDb, isClient } from "@/lib/firebase";
import { useLiveQuery } from "@/lib/useLiveQuery";
import { EventProvider } from "@/lib/eventContext";
import { createEvent, deleteEventFull, updateEvent } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { SyncChip } from "@/components/SyncChip";
import type { EventDoc } from "@/lib/types";

import EventsTab from "./EventsTab";
import JudgesTab from "./JudgesTab";
import CategoriesTab from "./CategoriesTab";
import ParticipantsTab from "./ParticipantsTab";
import RoundsTab from "./RoundsTab";
import MonitorTab from "./MonitorTab";
import ResultsTab from "./ResultsTab";
import AuditTab from "./AuditTab";
import SettingsTab from "./SettingsTab";
import DebugTab from "./DebugTab";

const TABS = [
  { id: "sesi", label: "Sesi" },
  { id: "juri", label: "Juri" },
  { id: "kategori", label: "Kategori" },
  { id: "peserta", label: "Peserta" },
  { id: "ronde", label: "Ronde & Eliminasi" },
  { id: "monitor", label: "Monitor" },
  { id: "hasil", label: "Hasil & Rekap" },
  { id: "audit", label: "Audit" },
  { id: "pengaturan", label: "Pengaturan" },
  { id: "debug", label: "Debug" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function OperatorDashboard({ email }: { email: string }) {
  const eventsQ = useMemo(
    () => (isClient ? query(collection(getDb(), "events"), orderBy("createdAt", "desc")) : null),
    []
  );
  const eventsLQ = useLiveQuery<EventDoc>(eventsQ);
  const events = eventsLQ.data.filter((e) => !e.id.startsWith("__"));

  const [eventId, setEventId] = useState<string>("");
  const [tab, setTab] = useState<TabId>("sesi");
  const modal = useModal();
  const toast = useToast();

  // Pilih event tersimpan (pointer navigasi saja; sumber data tetap Firestore)
  useEffect(() => {
    if (!isClient) return;
    const saved = localStorage.getItem("dej.operator.event");
    const exists = saved && events.some((e) => e.id === saved);
    if (!eventId && exists) setEventId(saved!);
    if (!eventId && !saved && events.length > 0) setEventId(events[0].id);
  }, [events, eventId]);

  const selectEvent = (id: string) => {
    setEventId(id);
    if (isClient) localStorage.setItem("dej.operator.event", id);
  };

  const current = events.find((e) => e.id === eventId) ?? null;

  const doCreateEvent = async () => {
    const name = await modal.prompt({ title: "Buat Event Baru", message: "Nama kejuaraan/sesi:", placeholder: "mis. Kejuaraan Kota 2026" });
    if (!name) return;
    const code = await modal.prompt({ title: "Kode Lomba", message: "Kode unik untuk login juri (3-24, huruf besar/angka):", placeholder: "mis. DANCECO26" });
    if (!code) return;
    try {
      const id = await createEvent(email, name, code);
      selectEvent(id);
      toast("success", "Event dibuat");
      setTab("sesi");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doDeleteEvent = async () => {
    if (!current) return;
    const ok = await modal.confirm({
      title: "Hapus Event?",
      message: `Seluruh data event "${current.name}" (kategori, peserta, suara) akan dihapus permanen. Lanjutkan?`,
      danger: true,
      confirmLabel: "Hapus",
    });
    if (!ok) return;
    const ok2 = await modal.confirm({ title: "Konfirmasi Terakhir", message: "Yakin? Tindakan ini tidak bisa dibatalkan.", danger: true, confirmLabel: "Ya, hapus" });
    if (!ok2) return;
    try {
      await deleteEventFull(email, current.id);
      selectEvent("");
      toast("success", "Event dihapus");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doSetStatus = async (status: "persiapan" | "berlangsung" | "selesai") => {
    if (!current) return;
    await updateEvent(email, current.id, { status });
    toast("success", `Status event: ${status}`);
  };

  return (
    <div className="min-h-screen bg-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-gradient-to-r from-slate-900 to-slate-800 text-white shadow-lg">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-cyan-500 text-sm font-black">
              DS
            </Link>
            <div>
              <div className="text-sm font-extrabold">Dancesport E-Judging — Operator</div>
              <div className="text-xs text-slate-400">{email}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {current && (
              <select
                value={eventId}
                onChange={(e) => selectEvent(e.target.value)}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white outline-none"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id} className="text-slate-900">
                    {e.name} ({e.code})
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={doCreateEvent}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold hover:bg-brand-500"
            >
              + Event
            </button>
            <SyncChip />
            <button
              onClick={() => getAuthClient().signOut()}
              className="rounded-lg border border-white/25 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10"
            >
              Keluar
            </button>
          </div>
        </div>
        {/* Tab nav */}
        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 pb-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-extrabold transition ${
                tab === t.id ? "bg-white text-brand-700 shadow" : "text-slate-300 hover:bg-white/10"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">
        {events.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-lg font-extrabold text-slate-700">Belum ada event</p>
            <p className="mt-1 text-sm text-slate-500">Klik tombol <b>+ Event</b> di atas untuk membuat kejuaraan pertama.</p>
          </div>
        ) : !current ? (
          <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">Pilih event di header.</div>
        ) : (
          <EventProvider eventId={current.id} scope="operator">
            {tab === "sesi" && (
              <EventsTab
                actor={email}
                eventId={current.id}
                event={current}
                onDelete={doDeleteEvent}
                onSetStatus={doSetStatus}
              />
            )}
            {tab === "juri" && <JudgesTab actor={email} />}
            {tab === "kategori" && <CategoriesTab actor={email} />}
            {tab === "peserta" && <ParticipantsTab actor={email} />}
            {tab === "ronde" && <RoundsTab actor={email} />}
            {tab === "monitor" && <MonitorTab />}
            {tab === "hasil" && <ResultsTab actor={email} />}
            {tab === "audit" && <AuditTab />}
            {tab === "pengaturan" && <SettingsTab actor={email} eventId={current.id} />}
            {tab === "debug" && <DebugTab actor={email} eventId={current.id} />}
          </EventProvider>
        )}
      </main>
    </div>
  );
}
