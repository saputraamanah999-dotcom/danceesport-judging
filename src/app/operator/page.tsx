"use client";

/**
 * Login operator — SUPABASE AUTH v4.0 (pengganti Firebase Auth).
 * Email/password; akun PERTAMA otomatis menjadi admin (klaim via RPC claim_admin).
 * Bila sudah ada admin lain, akun baru ditambahkan admin aktif lewat tab Pengaturan.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { isClient, sb, sbErrorText } from "@/lib/supabase";
import OperatorDashboard from "@/components/operator/OperatorDashboard";

/** Pesan error Supabase Auth dalam bahasa manusia. */
function authErrorToText(message: string): string {
  const m = message ?? "";
  if (/invalid login credentials/i.test(m)) return "Email atau password salah. Periksa lagi ketikannya.";
  if (/email not confirmed/i.test(m))
    return "Email belum dikonfirmasi. Cek kotak masuk/spam untuk link verifikasi, ATAU matikan 'Confirm email' di Supabase Dashboard → Authentication → Sign In / Up, ATAU daftarkan ulang lewat menu 'Buat akun baru'.";
  if (/rate limit|too many/i.test(m)) return "Terlalu banyak percobaan. Tunggu 1-2 menit, lalu coba lagi.";
  if (/signup requires a valid password/i.test(m)) return "Password minimal 6 karakter.";
  if (/Failed to fetch|network/i.test(m)) return "Koneksi internet bermasalah. Periksa jaringan lalu coba lagi.";
  return m || "Gagal masuk. Periksa koneksi lalu coba lagi.";
}

export default function OperatorLoginPage() {
  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [showSignup, setShowSignup] = useState(false);
  const claims = useRef<Map<string, Promise<boolean>>>(new Map());

  /**
   * Pastikan akun ini terdaftar sebagai operator (admins). Bila belum ada admin
   * sama sekali -> klaim otomatis via RPC. Bila sudah ada -> harus ditambahkan
   * admin aktif (atau memang sudah terdaftar).
   */
  const ensureAdminDoc = (u: { id: string; email: string | null }): Promise<boolean> => {
    const existing = claims.current.get(u.id);
    if (existing) return existing;
    const p = (async (): Promise<boolean> => {
      try {
        const db = sb();
        const { data: rows } = await db.from("admins").select("uid, active").eq("uid", u.id).limit(1);
        const mine = (rows?.[0] ?? null) as { uid: string; active: boolean } | null;
        if (mine && mine.active !== false) return true;
        const { data, error } = await db.rpc("claim_admin");
        if (error) {
          setClaimError(sbErrorText(error));
          return false;
        }
        setClaimError(null);
        return data === "claimed" || data === "already";
      } catch (err) {
        setClaimError((err as Error).message);
        return false;
      } finally {
        claims.current.delete(u.id);
      }
    })();
    claims.current.set(u.id, p);
    return p;
  };

  useEffect(() => {
    if (!isClient) return;
    const { data } = sb().auth.onAuthStateChange((_e, session) => {
      const u = session?.user ?? null;
      setChecking(true);
      if (!u) {
        setUser(null);
        setIsAdmin(null);
        setClaimError(null);
        setChecking(false);
        return;
      }
      const uInfo = { id: u.id, email: u.email ?? null };
      setUser(uInfo);
      void ensureAdminDoc(uInfo)
        .then((ok) => setIsAdmin(ok))
        .finally(() => setChecking(false));
    });
    return () => data.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setClaimError(null);
    setBusy(true);
    try {
      const { error: err } = await sb().auth.signInWithPassword({ email: email.trim(), password });
      if (err) setError(authErrorToText(err.message));
    } catch (err) {
      setError(authErrorToText((err as Error).message));
    }
    setBusy(false);
  };

  const doSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setClaimError(null);
    setBusy(true);
    try {
      const { data, error: err } = await sb().auth.signUp({ email: email.trim(), password });
      if (err) {
        setError(authErrorToText(err.message));
      } else if (data.session) {
        // Autoconfirm aktif: langsung ter-klaim sebagai admin pertama
        setError(null);
      } else {
        setError("Akun dibuat. Cek email untuk link verifikasi (atau matikan 'Confirm email' di Supabase Dashboard → Authentication), lalu masuk di sini.");
      }
    } catch (err) {
      setError(authErrorToText((err as Error).message));
    }
    setBusy(false);
  };

  const doRetry = async () => {
    if (!user) return;
    setChecking(true);
    const ok = await ensureAdminDoc(user);
    setIsAdmin(ok);
    setChecking(false);
  };

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-900 to-slate-800">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-sm font-bold text-blue-200 hover:text-white">
          ← Beranda
        </Link>
        <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-white/20">Supabase Realtime</span>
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
            <form onSubmit={showSignup ? doSignup : doLogin} className="mt-4 space-y-3">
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
                  minLength={6}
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
                {busy ? "Memproses..." : showSignup ? "Daftar & Klaim Operator" : "Masuk"}
              </button>
            </form>
            <button
              onClick={() => { setShowSignup((s) => !s); setError(null); }}
              className="mt-3 w-full text-center text-xs font-bold text-brand-700 hover:underline"
            >
              {showSignup ? "← Sudah punya akun? Masuk saja" : "Belum punya akun? Daftar di sini (akun pertama jadi admin)"}
            </button>
          </div>
        </div>
      ) : isAdmin === false ? (
        <div className="mx-auto mt-10 w-full max-w-lg px-4 pb-16">
          <div className="rounded-2xl bg-white p-6 shadow-xl">
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
              Email &amp; password sudah benar — akun ini belum terdaftar sebagai operator.
            </div>
            <h1 className="mt-3 text-lg font-extrabold text-slate-900">Akun belum jadi operator</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              {claimError ?? "Operator lain sudah terdaftar di database Supabase."} Minta admin aktif menambahkan email{" "}
              <code className="rounded bg-slate-100 px-1 font-mono text-xs">{user.email}</code> lewat tab <b>Pengaturan → Operator</b>.
              Bila Anda memang operator utama dan belum ada admin lain, jalankan ulang pemeriksaan.
            </p>
            <button
              onClick={doRetry}
              className="mt-4 w-full rounded-xl bg-emerald-600 py-3.5 text-sm font-extrabold text-white hover:bg-emerald-700"
            >
              Cek Ulang
            </button>
            <button
              onClick={() => void sb().auth.signOut()}
              className="mt-2 w-full rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Keluar
            </button>
          </div>
        </div>
      ) : (
        <OperatorDashboard email={user.email ?? user.id} />
      )}
    </main>
  );
}
