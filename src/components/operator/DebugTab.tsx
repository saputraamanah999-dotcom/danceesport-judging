"use client";

/**
 * Tab Debug — v4.0 Supabase.
 * - Status koneksi ke Supabase (tabel ada/tidak, realtime, auth anonim).
 * - SQL setup: lihat & salin supabase_setup.sql untuk dijalankan SEKALI di SQL Editor.
 * - Alat perbaikan: rapikan nomor urut kategori & peserta (1..n).
 */
import { useEffect, useState } from "react";
import { sb, sbErrorText, supabaseConfig } from "@/lib/supabase";
import { SUPABASE_SETUP_SQL } from "@/lib/setupSql";
import { repairCounters } from "@/lib/operatorActions";
import { useEventData } from "@/lib/eventContext";
import { copyToClipboard } from "@/lib/csv";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";

interface CheckRow {
  label: string;
  ok: boolean | null;
  detail: string;
}

export default function DebugTab({ actor, eventId }: { actor: string; eventId: string }) {
  const { event, judges, sessions, categories, participants, refreshAll } = useEventData();
  const toast = useToast();
  const modal = useModal();
  const [checks, setChecks] = useState<CheckRow[]>([]);
  const [checking, setChecking] = useState(true);
  const [showSql, setShowSql] = useState(false);
  const [busy, setBusy] = useState(false);

  const runChecks = async () => {
    setChecking(true);
    const rows: CheckRow[] = [];
    const client = sb();

    // 1. Konfigurasi
    rows.push({
      label: "Konfigurasi Supabase",
      ok: !!client,
      detail: `URL: ${supabaseConfig.url}`,
    });

    // 2. Tabel utama bisa dibaca (RLS + DDL sudah dijalankan)
    try {
      const { error } = await client.from("events").select("id", { count: "exact", head: true });
      rows.push({
        label: "Tabel database (DDL supabase_setup.sql)",
        ok: !error,
        detail: error ? sbErrorText(error) : "Tabel ada dan bisa dibaca lewat API",
      });
    } catch (e) {
      rows.push({ label: "Tabel database", ok: false, detail: (e as Error).message });
    }

    // 3. Realtime: status channel
    const ch = client.channel("db:debug-probe");
    const status = await new Promise<string>((resolve) => {
      const t = setTimeout(() => resolve("timeout"), 8000);
      ch.subscribe((s: string) => {
        clearTimeout(t);
        resolve(s);
      });
    });
    rows.push({
      label: "Realtime (postgres_changes)",
      ok: status === "SUBSCRIBED",
      detail: status === "SUBSCRIBED" ? "Channel realtime terhubung" : `Status: ${status} — cek Realtime aktif di Supabase Dashboard`,
    });
    await client.removeChannel(ch);

    // 4. Auth anonim untuk juri
    let anonOn = false;
    try {
      const res = await fetch(`${supabaseConfig.url}/auth/v1/settings`, {
        headers: { apikey: supabaseConfig.anonKey },
      });
      const j = (await res.json()) as { anonymous_users?: boolean };
      anonOn = j.anonymous_users === true;
    } catch {
      anonOn = false;
    }
    rows.push({
      label: "Anonymous sign-ins (login juri)",
      ok: anonOn,
      detail: anonOn
        ? "Aktif — juri bisa masuk tanpa akun"
        : "NONAKTIF — aktifkan di Dashboard Supabase → Authentication → Sign In / Up → Anonymous sign-ins: ON",
    });

    // 5. Data event saat ini
    rows.push({
      label: "Data event aktif",
      ok: !!event,
      detail: event
        ? `${event.name} · ${judges.length} juri · ${categories.length} kategori · ${participants.length} peserta · ${sessions.length} sesi`
        : "Tidak ada event aktif",
    });

    setChecks(rows);
    setChecking(false);
  };

  useEffect(() => {
    void runChecks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  const doRepair = async () => {
    const ok = await modal.confirm({
      title: "Rapikan nomor urut?",
      message: "Kategori dinomori ulang 1..n (urutan sekarang dipertahankan) dan peserta 1..n per kategori. Ini memperbaiki nomor yang loncat/berantakan.",
      confirmLabel: "Rapikan",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await repairCounters(actor, eventId);
      await refreshAll();
      toast("success", `Nomor urut dirapikan: ${res.categories} kategori + ${res.participants} peserta diperbarui`);
    } catch (e) {
      toast("error", friendlyError(e));
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      {/* Status */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-slate-900">Status Koneksi Supabase</h2>
          <button onClick={() => void runChecks()} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold hover:bg-slate-50">
            {checking ? "Memeriksa..." : "Periksa Ulang"}
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {checks.map((c) => (
            <div key={c.label} className="flex items-start gap-2 rounded-xl border border-slate-200 p-2.5">
              <span className={`mt-0.5 h-2.5 w-2.5 flex-none rounded-full ${c.ok === null ? "bg-slate-300" : c.ok ? "bg-emerald-500" : "bg-red-500"}`} />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-800">{c.label}</div>
                <div className="break-words text-xs text-slate-500">{c.detail}</div>
              </div>
            </div>
          ))}
          {checking && <p className="text-xs text-slate-500">Memeriksa…</p>}
        </div>
      </section>

      {/* SQL setup */}
      <section className="rounded-2xl border border-brand-200 bg-brand-50 p-5 shadow-card">
        <h2 className="text-base font-extrabold text-brand-900">SQL Setup (sekali tempel)</h2>
        <p className="mt-1 text-sm text-brand-800">
          Bila pengecekan di atas merah pada &quot;Tabel database&quot;: buka{" "}
          <b>Supabase Dashboard → SQL Editor → New query</b>, tempel seluruh SQL di bawah, lalu <b>Run</b>. Sekali saja,
          aman dijalankan ulang. Setelah itu aktifkan <b>Anonymous sign-ins</b> (Authentication → Sign In / Up) bila belum.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => copyToClipboard(SUPABASE_SETUP_SQL).then((ok) => toast(ok ? "success" : "error", ok ? "SQL setup tersalin" : "Gagal menyalin"))}
            className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700"
          >
            Salin SQL Setup
          </button>
          <button onClick={() => setShowSql((s) => !s)} className="rounded-xl border border-brand-300 bg-white px-4 py-2.5 text-sm font-bold text-brand-700 hover:bg-brand-100">
            {showSql ? "Sembunyikan SQL" : "Lihat SQL"}
          </button>
        </div>
        {showSql && (
          <textarea
            readOnly
            value={SUPABASE_SETUP_SQL}
            className="mt-3 h-72 w-full rounded-xl bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-emerald-200 outline-none"
          />
        )}
      </section>

      {/* Alat perbaikan */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Alat Perbaikan</h2>
        <p className="mt-1 text-xs text-slate-500">
          Rapikan nomor urut kategori (1..n) dan peserta (1..n per kategori) bila nomor tampak loncat/berantakan.
        </p>
        <button
          onClick={doRepair}
          disabled={busy}
          className="mt-3 rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {busy ? "Memperbaiki..." : "Rapikan Nomor Urut"}
        </button>
      </section>

      {/* Info teknis */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card text-xs leading-relaxed text-slate-600">
        <div className="font-bold text-slate-800">Info teknis</div>
        <p className="mt-1">
          Realtime: postgres_changes (1 channel per halaman) — tanpa kuota baca harian seperti Firestore. Database:
          PostgreSQL Supabase dengan Row Level Security; kunci yang dibundel hanya kunci PUBLISHABLE (publik).
          Secret key TIDAK pernah ada di aplikasi/git.
        </p>
      </section>
    </div>
  );
}
