"use client";

/**
 * Dashboard operator: pilih/buat event, lalu tab kerja.
 * Semua tab membaca data realtime dari EventProvider (onSnapshot per collection).
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { sb, sbErrorText, mapEvent, isClient } from "@/lib/supabase";
import { EventProvider } from "@/lib/eventContext";
import { createEvent, deleteEventFull } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { EventDoc, WithId } from "@/lib/types";

import EventsTab from "./EventsTab";
import JudgesTab from "./JudgesTab";
import CategoriesTab from "./CategoriesTab";
import ParticipantsTab from "./ParticipantsTab";
import RoundsTab from "./RoundsTab";
import MonitorTab from "./MonitorTab";
import ResultsTab from "./ResultsTab";
import SettingsTab from "./SettingsTab";
import DebugTab from "./DebugTab";
import AutomationRunner from "./AutomationRunner";

const TABS = [
  { id: "sesi", label: "Sesi" },
  { id: "juri", label: "Juri" },
  { id: "kategori", label: "Kategori" },
  { id: "peserta", label: "Peserta" },
  { id: "ronde", label: "Ronde & Eliminasi" },
  { id: "monitor", label: "Monitor" },
  { id: "hasil", label: "Hasil & Rekap" },
  { id: "pengaturan", label: "Pengaturan" },
  { id: "debug", label: "Debug" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Hook kecil: daftar event realtime (postgres_changes) untuk pemilih event di header. */
function useLiveEvents(): { events: WithId<EventDoc>[]; error: string | null; eventsLoading: boolean; refresh: () => void } {
  const [events, setEvents] = useState<WithId<EventDoc>[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  useEffect(() => {
    const client = sb();
    let alive = true;
    const fetchAll = async () => {
      const { data, error } = await client.from("events").select("*").order("created_at", { ascending: false });
      if (!alive) return;
      if (error) setError(sbErrorText(error));
      else { setError(null); setEvents((data ?? []).map(mapEvent) as WithId<EventDoc>[]); }
      setEventsLoading(false);
    };
    void fetchAll();
    const ch = client.channel("db:events-list")
      .on("postgres_changes" as const, { event: "*" as const, schema: "public", table: "events" }, () => void fetchAll())
      .subscribe();
    return () => { alive = false; void client.removeChannel(ch); };
  }, [tick]);
  return { events: events.filter((e) => !e.id.startsWith("__")), error, eventsLoading, refresh };
}

export default function OperatorDashboard({ email }: { email: string }) {
  const { events: list, error: eventsError, eventsLoading, refresh: refreshEvents } = useLiveEvents();
  const events = list;

  const [eventId, setEventId] = useState<string>("");
  const [tab, setTab] = useState<TabId>("sesi");
  const modal = useModal();
  const toast = useToast();

  // Pilih event tersimpan (pointer navigasi saja; sumber data tetap Supabase)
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

  const doCreateEvent = async () => {
    const name = await modal.prompt({ title: "Buat Event Baru", message: "Nama kejuaraan/sesi:", placeholder: "mis. Kejuaraan Kota 2026" });
    if (!name) return;
    const suggested = (name.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "EVENT") + String(Math.floor(Math.random() * 90) + 10);
    const code = await modal.prompt({ title: "Kode Lomba", message: "Kode unik untuk login juri — SUDAH DIISI OTOMATIS dari nama, boleh diganti:", initial: suggested, placeholder: "mis. DANCECO26" });
    if (!code) return;
    try {
      const id = await createEvent(email, name, code);
      selectEvent(id);
      toast("success", "Event dibuat — atur info & juri di tab Sesi, kategori di tab Kategori");
      setTab("sesi");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const current = events.find((e) => e.id === eventId) ?? null;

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
      toast("error", friendlyError(e));
    }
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
              onClick={refreshEvents}
              title="Muat ulang daftar event"
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20"
            >
              ⟳
            </button>
            <button
              onClick={doCreateEvent}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold hover:bg-brand-500"
            >
              + Event
            </button>
            <button
              onClick={() => void sb().auth.signOut()}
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
        {eventsError && (
          <div className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
            {eventsError} <button onClick={() => window.location.reload()} className="ml-2 rounded bg-red-100 px-2 py-1 text-xs">Muat Ulang</button>
          </div>
        )}
        {events.length === 0 && eventsLoading ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-lg font-extrabold text-slate-700">Memuat daftar event…</p>
            <p className="mt-1 text-sm text-slate-500">Mengambil data dari Supabase.</p>
          </div>
        ) : events.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-lg font-extrabold text-slate-700">Belum ada event</p>
            <p className="mt-1 text-sm text-slate-500">Klik tombol <b>+ Event</b> di atas untuk membuat kejuaraan pertama.</p>
          </div>
        ) : !current ? (
          <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">Pilih event di header.</div>
        ) : (
          <EventProvider eventId={current.id} scope="operator">
            {/* V3.3: mesin gugur otomatis + lanjutkan otomatis (berjalan selama halaman terbuka) */}
            <AutomationRunner actor={email} />
            {tab === "sesi" && (
              <EventsTab
                actor={email}
                eventId={current.id}
                event={current}
                onDelete={doDeleteEvent}
              />
            )}
            {tab === "juri" && <JudgesTab actor={email} />}
            {tab === "kategori" && <CategoriesTab actor={email} />}
            {tab === "peserta" && <ParticipantsTab actor={email} />}
            {tab === "ronde" && <RoundsTab actor={email} />}
            {tab === "monitor" && <MonitorTab />}
            {tab === "hasil" && <ResultsTab actor={email} />}
            {tab === "pengaturan" && <SettingsTab actor={email} eventId={current.id} />}
            {tab === "debug" && <DebugTab actor={email} eventId={current.id} />}
          </EventProvider>
        )}
      </main>
    </div>
  );
}
