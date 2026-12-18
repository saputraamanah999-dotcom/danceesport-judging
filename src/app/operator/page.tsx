"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { getAuthClient, getDb, isClient } from "@/lib/firebase";
import { SyncChip } from "@/components/SyncChip";
import OperatorDashboard from "@/components/operator/OperatorDashboard";
import { RULES_SNIPPET } from "@/lib/rulesSnippet";

/** Pesan error Firebase Auth dalam bahasa manusia (bukan kode mentah). */
function authErrorToText(code: string): string {
  const c = code ?? "";
  if (!c) return "Gagal masuk. Cek koneksi internet lalu coba lagi.";
  if (
    c.includes("invalid-credential") ||
    c.includes("wrong-password") ||
    c.includes("user-not-found") ||
    c.includes("invalid-email")
  )
    return "Email atau password salah. Periksa lagi ketikannya (hati-hati autocorrect HP).";
  if (c.includes("too-many-requests"))
    return "Terlalu banyak percobaan. Tunggu 1-2 menit, lalu coba lagi.";
  if (c.includes("operation-not-allowed"))
    return "Provider Email/Password belum diaktifkan: Firebase Console → Authentication → Sign-in method → aktifkan Email/Password.";
  if (c.includes("unauthorized-domain"))
    return "Domain aplikasi belum terdaftar: Firebase Console → Authentication → Settings → Authorized domains → tambahkan domain situs ini.";
  if (c.includes("network-request-failed"))
    return "Koneksi internet bermasalah. Periksa jaringan lalu coba lagi.";
  if (c.includes("user-disabled"))
    return "Akun ini dinonaktifkan di Firebase Console.";
  return `Gagal masuk (${c}). Periksa koneksi lalu coba lagi.`;
}

export default function OperatorLoginPage() {
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const claims = useRef<Map<string, Promise<boolean>>>(new Map());

  /**
   * Pastikan dokumen admins/{uid} ada (klaim operator pada login pertama).
   * Dipanggul lewat Map agar tidak dobel-tulis saat listener + form sama-sama memanggil.
   * Bila rules belum memperbolehkan klaim, hasilnya false + claimError terisi.
   */
  const ensureAdminDoc = (u: User): Promise<boolean> => {
    const existing = claims.current.get(u.uid);
    if (existing) return existing;
    const p = (async (): Promise<boolean> => {
      try {
        const db = getDb();
        const snap = await getDoc(doc(db, "admins", u.uid));
        if (snap.exists() && (snap.data() as { active?: boolean }).active !== false) {
          return true;
        }
        await setDoc(
          doc(db, "admins", u.uid),
          {
            email: u.email ?? "",
            role: "operator",
            active: true,
            via: snap.exists() ? "perbaikan-login" : "login-pertama",
            ...(snap.exists() ? {} : { createdAt: serverTimestamp() }),
          },
          { merge: true },
        );
        return true;
      } catch (err) {
        const code = (err as { code?: string }).code ?? "";
        setClaimError(code || (err as Error).message || "permission-denied");
        return false;
      } finally {
        claims.current.delete(u.uid);
      }
    })();
    claims.current.set(u.uid, p);
    return p;
  };

  useEffect(() => {
    if (!isClient) return;
    const unsub = onAuthStateChanged(getAuthClient(), (u) => {
      setChecking(true);
      if (!u) {
        setUser(null);
        setIsAdmin(null);
        setClaimError(null);
        setChecking(false);
        return;
      }
      setUser(u);
      // TIDAK ada signOut otomatis lagi: bila server menolak, panel perbaikan
      // ditampilkan dengan langkah jelas (dulu inilah penyebab "mental" diam-diam).
      void ensureAdminDoc(u)
        .then((ok) => {
          setIsAdmin(ok);
        })
        .finally(() => setChecking(false));
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setClaimError(null);
    setBusy(true);
    try {
      await signInWithEmailAndPassword(getAuthClient(), email.trim(), password);
      // Listener onAuthStateChanged yang menyelesaikan klaim + membuka dashboard.
    } catch (err) {
      setError(authErrorToText((err as { code?: string }).code ?? ""));
    }
    setBusy(false);
  };

  const doRetry = async () => {
    if (!user) return;
    setRetrying(true);
    setClaimError(null);
    const ok = await ensureAdminDoc(user);
    setIsAdmin(ok);
    if (!ok) setClaimError((prev) => prev ?? "permission-denied");
    setRetrying(false);
  };

  const copyRules = async () => {
    try {
      await navigator.clipboard.writeText(RULES_SNIPPET);
      setCopied(true);
    } catch {
      // Fallback browser lama: textarea tersembunyi (tidak terkena blokir anti-salin,
      // karena target event-nya textarea).
      const ta = document.createElement("textarea");
      ta.value = RULES_SNIPPET;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      document.body.removeChild(ta);
      setCopied(ok);
    }
    window.setTimeout(() => setCopied(false), 6000);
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
        <div className="grid min-h-[60vh] place-items-center px-4 text-center text-slate-300">
          <div>
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-500 border-t-white" />
            <p className="mt-3 text-sm font-semibold">Memeriksa sesi operator...</p>
          </div>
        </div>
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
                  autoCapitalize="none"
                  autoCorrect="off"
                  inputMode="email"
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
        </div>
      ) : isAdmin === false ? (
        <div className="mx-auto mt-10 w-full max-w-lg px-4 pb-16">
          <div className="rounded-2xl bg-white p-6 shadow-xl">
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
              Email &amp; password sudah benar — tinggal satu langkah perbaikan.
            </div>
            <h1 className="mt-3 text-lg font-extrabold text-slate-900">Pasang Rules ke Firebase (sekali saja)</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Server belum mengenal akun operator
              {claimError ? (
                <>
                  {" "}
                  (kode: <code className="rounded bg-slate-100 px-1 font-mono text-xs">{claimError}</code>)
                </>
              ) : null}
              . Ini bukan salah password — dokumen operator belum bisa dibuat karena Firestore Rules di
              server masih versi lama. Bisa dibereskan langsung dari HP dalam 1-2 menit, tanpa npm dan
              tanpa komputer.
            </p>
            <button
              onClick={copyRules}
              className="mt-4 w-full rounded-xl bg-brand-600 py-3.5 text-sm font-extrabold text-white hover:bg-brand-700"
            >
              {copied ? "Tersalin! Lanjut ke langkah 2" : "1. Salin Rules (tap di sini)"}
            </button>
            <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-slate-700">
              <li>Tap tombol di atas sampai muncul &quot;Tersalin&quot;.</li>
              <li>
                Buka{" "}
                <a
                  href="https://console.firebase.google.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-brand-700 underline"
                >
                  console.firebase.google.com
                </a>{" "}
                di tab baru → pilih project <b className="font-mono">danceeco-650ec</b>.
              </li>
              <li>
                Menu kiri: <b>Build → Firestore Database</b> → pilih tab <b>Rules</b>.
              </li>
              <li>Hapus semua isinya, lalu tempel (paste) rules yang tadi tersalin.</li>
              <li>
                Tap <b>Publish</b>, tunggu sampai selesai.
              </li>
              <li>Kembali ke halaman ini, tap tombol di bawah.</li>
            </ol>
            <button
              onClick={doRetry}
              disabled={retrying}
              className="mt-4 w-full rounded-xl bg-emerald-600 py-3.5 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {retrying ? "Memeriksa ulang..." : "6. Coba Lagi"}
            </button>
            <button
              onClick={() => signOut(getAuthClient())}
              className="mt-2 w-full rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Keluar
            </button>
          </div>
        </div>
      ) : (
        <OperatorDashboard email={user.email ?? user.uid} />
      )}
    </main>
  );
}
