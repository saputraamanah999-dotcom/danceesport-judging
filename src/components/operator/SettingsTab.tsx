"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, updateDoc } from "firebase/firestore";
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  reauthenticateWithCredential,
  signOut as secondarySignOut,
  updatePassword,
} from "firebase/auth";
import { deleteApp } from "firebase/app";
import { getSecondaryApp, getAuthClient, getDb, isClient } from "@/lib/firebase";
import { setOperatorActive, updateEvent } from "@/lib/operatorActions";
import { copyToClipboard } from "@/lib/csv";
import { useEventData } from "@/lib/eventContext";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { WithId } from "@/lib/types";

interface AdminRow {
  id: string;
  email?: string;
  role?: string;
  active?: boolean;
}

export default function SettingsTab({ actor, eventId }: { actor: string; eventId: string }) {
  const { event } = useEventData();
  const modal = useModal();
  const toast = useToast();

  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [newEmail, setNewEmail] = useState("");
  const [newPass, setNewPass] = useState("");
  const [curPass, setCurPass] = useState("");
  const [newPass2, setNewPass2] = useState("");
  const [points, setPoints] = useState<number[]>([7, 5, 4, 3, 2, 1]);

  useEffect(() => {
    if (!isClient) return;
    const unsub = onSnapshot(collection(getDb(), "admins"), (snap) => {
      setAdmins(snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as AdminRow[]);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (event?.pointsTable?.length) setPoints(event.pointsTable);
  }, [event?.pointsTable]);

  const doChangePassword = async () => {
    if (newPass !== newPass2) return toast("error", "Konfirmasi password tidak sama");
    if (newPass.length < 6) return toast("error", "Password minimal 6 karakter");
    try {
      const user = getAuthClient().currentUser;
      if (!user?.email) throw new Error("Sesi tidak ditemukan");
      const cred = EmailAuthProvider.credential(user.email, curPass);
      await reauthenticateWithCredential(user, cred);
      await updatePassword(user, newPass);
      setCurPass("");
      setNewPass("");
      setNewPass2("");
      toast("success", "Password operator diganti");
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      toast("error", code.includes("invalid-credential") ? "Password lama salah" : `Gagal: ${code || (e as Error).message}`);
    }
  };

  const doAddOperator = async () => {
    if (!newEmail.trim() || newPass.length < 6) return toast("warn", "Isi email dan password (min 6 karakter)");
    try {
      const sec = getSecondaryApp();
      const secAuth = getAuth(sec);
      const cred = await createUserWithEmailAndPassword(secAuth, newEmail.trim(), newPass);
      await updateDoc(doc(getDb(), "admins", cred.user.uid), {
        email: newEmail.trim(),
        role: "operator",
        active: true,
      });
      await secondarySignOut(secAuth);
      await deleteApp(sec);
      setNewEmail("");
      setNewPass("");
      toast("success", "Operator baru dibuat");
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      toast("error", code.includes("email-already-in-use") ? "Email sudah terdaftar" : `Gagal: ${code || (e as Error).message}`);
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
          <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="Password baru" className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
          <input type="password" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} placeholder="Ulangi password baru" className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
        </div>
        <button onClick={doChangePassword} className="mt-3 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
          Simpan Password
        </button>
      </section>

      {/* Operator */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Operator</h2>
        <div className="mt-2 space-y-2">
          {admins.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5">
              <div className="text-sm font-semibold">
                {a.email ?? a.id} <span className="text-xs text-slate-400">({a.role ?? "operator"})</span>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${a.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                  {a.active ? "aktif" : "nonaktif"}
                </span>
                <button
                  onClick={() => setOperatorActive(actor, eventId, a.id, !a.active)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50"
                >
                  {a.active ? "Nonaktifkan" : "Aktifkan"}
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Email operator baru</label>
            <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
          </div>
          <div className="w-40">
            <label className="mb-1 block text-xs font-bold uppercase text-slate-500">Password</label>
            <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
          </div>
          <button onClick={doAddOperator} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700">
            Tambah Operator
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
