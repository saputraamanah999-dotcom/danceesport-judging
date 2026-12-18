"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function LobbyPage() {
  const router = useRouter();
  const [liveInput, setLiveInput] = useState("");

  const goLive = () => {
    const v = liveInput.trim();
    if (!v) return;
    // Terima event id atau URL lengkap /live/{id}
    const m = v.match(/live\/([A-Za-z0-9_-]+)/);
    const id = m ? m[1] : v;
    router.push(`/live/${id}`);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 px-4 py-8">
      <div className="mb-2 text-center">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-cyan-500 text-2xl shadow-lg">
          <span className="text-white font-black">DS</span>
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Dancesport E-Judging &amp; Scrutineering</h1>
        <p className="mt-1 text-sm text-slate-500">Operator mengatur lomba - juri menilai lewat tablet - semua perangkat realtime</p>
      </div>

      <Link
        href="/operator"
        className="group flex items-center justify-between rounded-2xl border border-brand-700 bg-gradient-to-r from-brand-700 to-brand-500 px-6 py-5 text-white shadow-lg transition hover:from-brand-800 hover:to-brand-600"
      >
        <div>
          <div className="text-lg font-extrabold">Operator / Scrutineer</div>
          <div className="text-sm text-blue-100">Masuk dengan email &amp; password operator</div>
        </div>
        <span className="text-2xl transition group-hover:translate-x-1">→</span>
      </Link>

      <Link
        href="/juri"
        className="group flex items-center justify-between rounded-2xl border border-emerald-600 bg-gradient-to-r from-emerald-600 to-emerald-500 px-6 py-5 text-white shadow-lg transition hover:from-emerald-700 hover:to-emerald-600"
      >
        <div>
          <div className="text-lg font-extrabold">Juri (Tablet / HP)</div>
          <div className="text-sm text-emerald-100">Kode lomba + nomor juri + PIN</div>
        </div>
        <span className="text-2xl transition group-hover:translate-x-1">→</span>
      </Link>

      <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow">
        <div className="font-extrabold text-slate-800">Layar Publik / Hasil</div>
        <p className="mt-1 text-sm text-slate-500">
          Masukkan event ID atau tautan yang dibagikan operator. Hanya hasil yang sudah dipublikasikan yang tampil.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            value={liveInput}
            onChange={(e) => setLiveInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && goLive()}
            placeholder="event ID atau https://…/live/xxxx"
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
          />
          <button
            onClick={goLive}
            className="rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-700"
          >
            Buka
          </button>
        </div>
      </div>

      <p className="mt-2 text-center text-xs text-slate-400">
        Teks di aplikasi ini dilindungi (tidak bisa disalin); kolom ketik tetap bisa dipakai.
      </p>
    </main>
  );
}
