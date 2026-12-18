"use client";

/**
 * Masuk juri: kode lomba + nomor juri + PIN (Firebase Anonymous Auth).
 * Sesi bertahan setelah refresh; pointer navigasi disimpan di localStorage
 * (sumber data tetap Firestore: sesi diverifikasi ulang tiap kali halaman dibuka).
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { getAuthClient, getDb, isClient } from "@/lib/firebase";
import { loginJudge } from "@/lib/judgeActions";
import JudgeTablet from "@/components/judge/JudgeTablet";
import { SyncChip } from "@/components/SyncChip";

export default function JuriPage() {
  const [phase, setPhase] = useState<"loading" | "login" | "tablet">("loading");
  const [user, setUser] = useState<User | null>(null);
  const [pointer, setPointer] = useState<{ eventId: string; judgeId: string; judgeName: string } | null>(null);
  const [code, setCode] = useState("");
  const [number, setNumber] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pulihkan sesi: pointer + verifikasi dokumen sesi di Firestore
  useEffect(() => {
    if (!isClient) return;
    try {
      const raw = localStorage.getItem("dej.juri.pointer");
      if (raw) setPointer(JSON.parse(raw));
    } catch {
      localStorage.removeItem("dej.juri.pointer");
    }
    const unsub = onAuthStateChanged(getAuthClient(), async (u) => {
      setUser(u);
      if (!u) {
        setPhase("login");
        return;
      }
      try {
        const raw2 = localStorage.getItem("dej.juri.pointer");
        if (raw2) {
          const p = JSON.parse(raw2) as { eventId: string; judgeId: string; judgeName: string };
          const sess = await getDoc(doc(getDb(), "events", p.eventId, "judgeSessions", u.uid));
          if (sess.exists()) {
            setPointer(p);
            setPhase("tablet");
            return;
          }
        }
      } catch {
        // sesi tidak valid -> login ulang
      }
      localStorage.removeItem("dej.juri.pointer");
      setPhase("login");
    });
    return unsub;
  }, []);

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await loginJudge({ code, judgeNumber: parseInt(number, 10), pin });
      const p = { eventId: res.eventId, judgeId: res.judgeId, judgeName: res.judgeName };
      localStorage.setItem("dej.juri.pointer", JSON.stringify(p));
      setPointer(p);
      setPhase("tablet");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };

  if (phase === "loading") {
    return <div className="grid min-h-screen place-items-center text-slate-400">Memeriksa sesi...</div>;
  }

  if (phase === "tablet" && pointer && user) {
    return <JudgeTablet eventId={pointer.eventId} judgeId={pointer.judgeId} judgeName={pointer.judgeName} />;
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-800 to-emerald-700">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-sm font-bold text-emerald-100 hover:text-white">
          ← Beranda
        </Link>
        <SyncChip />
      </header>

      <div className="mx-auto mt-8 w-full max-w-sm px-4 pb-16">
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <h1 className="text-xl font-extrabold text-slate-900">Masuk Juri</h1>
          <p className="mt-1 text-sm text-slate-500">Gunakan data dari operator: kode lomba, nomor juri, dan PIN.</p>
          <form onSubmit={doLogin} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Kode lomba</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="mis. DANCECO26"
                className="w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-bold uppercase outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Nomor juri</label>
              <input
                required
                inputMode="numeric"
                value={number}
                onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
                placeholder="1"
                className="w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-bold outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">PIN</label>
              <input
                required
                inputMode="numeric"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••"
                className="w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-bold tracking-widest outline-none focus:border-emerald-600"
              />
            </div>
            {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-emerald-600 py-3.5 text-base font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? "Memproses..." : "Masuk"}
            </button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-emerald-200">
          Sesi bertahan setelah refresh. Kalau tablet mati, pilihan pulih otomatis.
        </p>
      </div>
    </main>
  );
}
