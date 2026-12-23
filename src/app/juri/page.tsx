"use client";

/**
 * Masuk juri DUA LANGKAH (spesifikasi V2 B.2) — Supabase v4.0:
 *   1) Juri memasukkan KODE LOMBA.
 *   2) Sistem menampilkan tombol nomor juri yang dibuat operator -> juri pilih -> MASUK.
 * PIN hanya diminta bila operator mengaktifkan PIN untuk event ini (PIN opsional).
 * Sesi bertahan setelah refresh; pointer navigasi disimpan di localStorage
 * (sumber data tetap Supabase: sesi diverifikasi ulang tiap kali halaman dibuka).
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { isClient, sb, sbErrorText } from "@/lib/supabase";
import { loginJudge, lookupEventByCode, onAuth, type JudgePick } from "@/lib/judgeActions";
import JudgeTablet from "@/components/judge/JudgeTablet";
import { WatermarkFooter } from "@/components/WatermarkFooter";

export default function JuriPage() {
  const [phase, setPhase] = useState<"loading" | "login" | "tablet">("loading");
  const [user, setUser] = useState<{ id: string } | null>(null);
  const [pointer, setPointer] = useState<{ eventId: string; judgeId: string; judgeName: string } | null>(null);

  // Login dua langkah
  const [code, setCode] = useState("");
  const [lookup, setLookup] = useState<{ eventId: string; eventName: string; pinRequired: boolean; judges: JudgePick[] } | null>(null);
  const [picked, setPicked] = useState<JudgePick | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pulihkan sesi: pointer + verifikasi dokumen sesi di Supabase
  useEffect(() => {
    if (!isClient) return;
    try {
      const raw = localStorage.getItem("dej.juri.pointer");
      if (raw) setPointer(JSON.parse(raw));
    } catch {
      localStorage.removeItem("dej.juri.pointer");
    }
    const unsub = onAuth(async (u) => {
      setUser(u ? { id: u.id } : null);
      if (!u) {
        setPhase("login");
        return;
      }
      try {
        const raw2 = localStorage.getItem("dej.juri.pointer");
        if (raw2) {
          const p = JSON.parse(raw2) as { eventId: string; judgeId: string; judgeName: string };
          const { data, error } = await sb().from("judge_sessions").select("uid").eq("uid", u.id).eq("event_id", p.eventId).limit(1);
          if (error) throw error;
          if (data && data.length > 0) {
            setPointer(p);
            setPhase("tablet");
            return;
          }
        }
      } catch (e) {
        // Gagal MEMBACA sesi (bukan sesi hilang): jangan langsung disuruh login ulang.
        setError(`Sesi Anda ada tetapi data tidak bisa dibaca: ${sbErrorText(e as { message?: string })} Coba lagi beberapa menit atau muat ulang halaman.`);
        setPhase("login");
        return;
      }
      localStorage.removeItem("dej.juri.pointer");
      setPhase("login");
    });
    return unsub;
  }, []);

  const doLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await lookupEventByCode(code);
      setLookup(res);
      setPicked(null);
      setPin("");
      if (res.judges.filter((j) => j.active).length === 0) {
        setError("Belum ada juri aktif pada lomba ini. Hubungi operator.");
      }
    } catch (err) {
      setLookup(null);
      setError((err as Error).message);
    }
    setBusy(false);
  };

  const doLogin = async () => {
    if (!picked || !lookup) return;
    setError(null);
    if (lookup.pinRequired && pin.length < 4) {
      setError("Masukkan PIN (4-6 angka) dari operator.");
      return;
    }
    setBusy(true);
    try {
      const res = await loginJudge({
        eventId: lookup.eventId,
        judgeId: picked.id,
        judgeOrder: picked.order,
        pin: lookup.pinRequired ? pin : "",
      });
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

  const activeJudges = lookup?.judges.filter((j) => j.active) ?? [];
  const inactiveJudges = lookup?.judges.filter((j) => !j.active) ?? [];

  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-b from-emerald-800 to-emerald-700">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-sm font-bold text-emerald-100 hover:text-white">
          ← Beranda
        </Link>
        <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-white/20">Supabase Realtime</span>
      </header>

      <div className="mx-auto mt-6 w-full max-w-md px-4 pb-16">
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <h1 className="text-xl font-extrabold text-slate-900">Masuk Juri</h1>
          {!lookup ? (
            <p className="mt-1 text-sm text-slate-500">Langkah 1 — masukkan KODE LOMBA dari operator.</p>
          ) : (
            <p className="mt-1 text-sm text-slate-500">
              Langkah 2 — pilih nomor juri Anda pada lomba{" "}
              <b className="text-emerald-700">{lookup.eventName}</b>.
            </p>
          )}

          {/* LANGKAH 1: kode lomba */}
          <form onSubmit={doLookup} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Kode lomba</label>
              <div className="flex gap-2">
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="MIS. DANCECO026"
                  className="w-full min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-3 text-base font-bold uppercase outline-none focus:border-emerald-600"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="whitespace-nowrap rounded-xl bg-slate-800 px-4 py-3 text-sm font-extrabold text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  {busy && !lookup ? "Mencari..." : "Cari"}
                </button>
              </div>
            </div>
          </form>

          {/* LANGKAH 2: pilih nomor juri */}
          {lookup && (
            <div className="mt-5 border-t border-slate-200 pt-4">
              <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Pilih nomor juri</div>
              <div className="grid grid-cols-3 gap-2">
                {activeJudges.map((j) => {
                  const on = picked?.id === j.id;
                  return (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => setPicked(j)}
                      className={`min-h-[64px] rounded-xl border-2 px-2 py-2 text-center transition active:scale-95 ${
                        on ? "border-emerald-600 bg-emerald-50 shadow-md" : "border-slate-200 bg-slate-50 hover:border-slate-400"
                      }`}
                    >
                      <div className={`text-sm font-extrabold ${on ? "text-emerald-700" : "text-slate-700"}`}>Juri {j.order}</div>
                      {j.name && j.name !== `Juri ${j.order}` && (
                        <div className="truncate text-[10px] font-semibold text-slate-500">{j.name}</div>
                      )}
                    </button>
                  );
                })}
              </div>
              {inactiveJudges.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {inactiveJudges.map((j) => (
                    <span key={j.id} className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-400 line-through">
                      Juri {j.order} (nonaktif)
                    </span>
                  ))}
                </div>
              )}

              {/* PIN opsional: hanya bila operator mengaktifkan PIN untuk event ini */}
              {lookup.pinRequired && (
                <div className="mt-4">
                  <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">
                    PIN (dari operator)
                  </label>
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
              )}

              {error && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>}

              <button
                type="button"
                onClick={doLogin}
                disabled={busy || !picked}
                className="mt-4 w-full rounded-xl bg-emerald-600 py-3.5 text-base font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? "Memproses..." : "MASUK"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLookup(null);
                  setPicked(null);
                  setError(null);
                }}
                className="mt-2 w-full rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-50"
              >
                ← Ganti kode lomba
              </button>
            </div>
          )}

          {/* Error langkah 1 */}
          {!lookup && error && (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-emerald-200">
          Sesi bertahan setelah refresh. Kalau tablet mati, pilihan pulih otomatis.
        </p>
      </div>

      {/* v4.1.3: watermark kredit — bagian bawah halaman juri (sama seperti operator) */}
      <WatermarkFooter tone="light" className="mt-auto px-4 pb-5 pt-2" />
    </main>
  );
}
