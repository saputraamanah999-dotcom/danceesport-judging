"use client";

/**
 * Pengaturan — SUPABASE v4.0.2.
 * - Ganti password akun operator ini (Supabase Auth updateUser).
 * - Daftar operator TIDAK bisa dikelola dari aplikasi (ditutup demi keamanan):
 *   akun baru hanya dibuat lewat Supabase Dashboard (Authentication → Users + tabel admins).
 * - Tabel poin final + tautan layar publik.
 */
import { useEffect, useState } from "react";
import { sb } from "@/lib/supabase";
import { updateEvent } from "@/lib/operatorActions";
import { copyToClipboard } from "@/lib/csv";
import { useEventData } from "@/lib/eventContext";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";

export default function SettingsTab({ actor, eventId }: { actor: string; eventId: string }) {
  const { event } = useEventData();
  const toast = useToast();

  const [newPass, setNewPass] = useState("");
  const [curPass, setCurPass] = useState("");
  const [newPass2, setNewPass2] = useState("");
  const [points, setPoints] = useState<number[]>([7, 5, 4, 3, 2, 1]);
  const [wm, setWm] = useState(event?.printWatermark ?? "");
  useEffect(() => { setWm(event?.printWatermark ?? ""); }, [event?.printWatermark]);

  useEffect(() => {
    if (event?.pointsTable?.length) setPoints(event.pointsTable);
  }, [event?.pointsTable]);

  const doChangePassword = async () => {
    if (newPass !== newPass2) return toast("error", "Konfirmasi password tidak sama");
    if (newPass.length < 6) return toast("error", "Password minimal 6 karakter");
    try {
      const { data, error } = await sb().auth.getUser();
      if (error || !data.user) throw new Error("Sesi tidak ditemukan");
      // Verifikasi ringan: password lama dipakai untuk login ulang tanpa menggeser sesi
      const { error: vErr } = await sb().auth.signInWithPassword({
        email: data.user.email ?? "",
        password: curPass,
      });
      if (vErr) throw new Error("Password lama salah");
      const { error: uErr } = await sb().auth.updateUser({ password: newPass });
      if (uErr) throw new Error(uErr.message);
      setCurPass("");
      setNewPass("");
      setNewPass2("");
      toast("success", "Password operator diganti");
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const doSaveWatermark = async () => {
    try {
      await updateEvent(actor, eventId, { watermark_text: wm.trim() });
      toast("success", "Watermark cetak disimpan (kosong = nama event)");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doSavePoints = async () => {
    try {
      await updateEvent(actor, eventId, { pointsTable: points.map((p) => (Number.isFinite(p) ? p : 0)) });
      toast("success", "Tabel poin final disimpan");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const liveLink = typeof window !== "undefined" ? `${window.location.origin}/live/${eventId}` : "";

  return (
    <div className="space-y-4">
      {/* Password */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Ganti Password Operator Ini</h2>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <input type="password" value={curPass} onChange={(e) => setCurPass(e.target.value)} placeholder="Password sekarang" className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
          <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="Password baru (min 6)" className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
          <input type="password" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} placeholder="Ulangi password baru" className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
        </div>
        <button onClick={doChangePassword} className="mt-3 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
          Simpan Password
        </button>
      </section>

      {/* Keamanan operator (info) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Keamanan Operator</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pendaftaran mandiri sudah <b>ditutup</b>: tidak ada tombol daftar di halaman login dan tidak ada menu
          penambahan operator di aplikasi. Satu-satunya cara masuk adalah email + password operator yang sudah
          terdaftar di Supabase. Untuk menambah/menghapus operator, lakukan lewat <b>Supabase Dashboard →
          Authentication → Users</b> dan tabel <code className="rounded bg-slate-100 px-1 font-mono text-xs">admins</code>.
        </p>
      </section>

      {/* Watermark cetak */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Watermark Cetak</h2>
        <p className="mt-1 text-xs text-slate-500">
          Teks diagonal transparan pada semua laporan cetak (Hasil A4/PDF, Rekap Juri, Daftar Peserta). Kosongkan untuk memakai nama event.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={wm}
            onChange={(e) => setWm(e.target.value)}
            placeholder="mis. Dewata Open 2026"
            className="min-w-[240px] flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600"
          />
          <button onClick={doSaveWatermark} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
            Simpan Watermark
          </button>
        </div>
      </section>

      {/* Tabel poin */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Tabel Poin Final</h2>
        <p className="mt-1 text-xs text-slate-500">Poin dipakai untuk hasil gabungan kategori kembar nama. Tempat di luar daftar = 0.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {points.map((p, i) => (
            <div key={i} className="w-24">
              <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Tempat {i + 1}</label>
              <input
                value={p}
                onChange={(e) => {
                  const v = parseInt(e.target.value.replace(/\D/g, "") || "0", 10);
                  setPoints((s) => s.map((x, idx) => (idx === i ? v : x)));
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none focus:border-brand-600"
              />
            </div>
          ))}
          <button onClick={doSavePoints} className="self-end rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
            Simpan
          </button>
        </div>
      </section>

      {/* Layar publik */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Layar Publik</h2>
        <p className="mt-1 text-xs text-slate-500">Bagikan tautan ini untuk menampilkan hasil yang sudah dipublikasikan (hanya baca, tanpa login).</p>
        <div className="mt-2 flex gap-2">
          <code className="min-w-0 flex-1 truncate rounded-xl bg-slate-50 px-3 py-2.5 text-sm font-mono text-brand-700 ring-1 ring-slate-200">{liveLink}</code>
          <button onClick={() => copyToClipboard(liveLink).then((ok) => toast(ok ? "success" : "warn", ok ? "Tersalin" : "Gagal menyalin"))} className="rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-700">
            Salin
          </button>
        </div>
      </section>
    </div>
  );
}
