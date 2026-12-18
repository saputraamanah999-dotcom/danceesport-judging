"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  type User,
} from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { getAuthClient, getDb, isClient } from "@/lib/firebase";
import { SyncChip } from "@/components/SyncChip";
import OperatorDashboard from "@/components/operator/OperatorDashboard";

export default function OperatorLoginPage() {
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isClient) return;
    const unsub = onAuthStateChanged(getAuthClient(), async (u) => {
      if (!u) {
        setUser(null);
        setIsAdmin(null);
        setChecking(false);
        return;
      }
      setUser(u);
      try {
        const adminSnap = await getDoc(doc(getDb(), "admins", u.uid));
        const admin = adminSnap.exists() && (adminSnap.data() as { active?: boolean }).active !== false;
        setIsAdmin(admin);
        if (!admin) await signOut(getAuthClient());
      } catch {
        setIsAdmin(false);
        await signOut(getAuthClient());
      }
      setChecking(false);
    });
    return unsub;
  }, []);

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signInWithEmailAndPassword(getAuthClient(), email.trim(), password);
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      setError(
        code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")
          ? "Email atau password salah."
          : code.includes("too-many-requests")
            ? "Terlalu banyak percobaan - tunggu sebentar."
            : `Gagal masuk (${code || "error"}). Pastikan Email/Password diaktifkan di Firebase Console.`
      );
    }
    setBusy(false);
  };

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-900 to-slate-800">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-sm font-bold text-blue-200 hover:text-white">
          ← Beranda
        </Link>
        <SyncChip />
      </header>

      {checking ? (
        <div className="grid min-h-[60vh] place-items-center text-slate-300">Memeriksa sesi...</div>
      ) : !user ? (
        <div className="mx-auto mt-10 w-full max-w-sm px-4 pb-16">
          <div className="rounded-2xl bg-white p-6 shadow-xl">
            <h1 className="text-xl font-extrabold text-slate-900">Login Operator</h1>
            <p className="mt-1 text-sm text-slate-500">Pengatur utama lomba (scrutineer).</p>
            <form onSubmit={doLogin} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
                  placeholder="operator@email.com"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium outline-none focus:border-brand-600"
                  placeholder="••••••••"
                />
              </div>
              {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-brand-600 py-3 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {busy ? "Memproses..." : "Masuk"}
              </button>
            </form>
          </div>
          <p className="mt-4 text-center text-xs text-slate-400">
            Akun operator dibuat oleh <code className="text-slate-300">npm run setup</code>
          </p>
        </div>
      ) : isAdmin === false ? (
        <div className="mx-auto mt-10 max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
          <p className="text-sm font-semibold text-slate-700">Akun ini bukan operator aktif.</p>
          <button
            className="mt-3 rounded-xl bg-slate-800 px-4 py-2 text-sm font-bold text-white"
            onClick={() => signOut(getAuthClient())}
          >
            Keluar
          </button>
        </div>
      ) : (
        <OperatorDashboard email={user.email ?? user.uid} />
      )}
    </main>
  );
}
