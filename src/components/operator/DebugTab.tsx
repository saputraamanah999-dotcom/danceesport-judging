"use client";

/**
 * Tab Debug & Perbaikan.
 * - Diagnostik: lingkungan (env/versi), auth, probe rules Firestore satu kali
 *   (bukan listener - hemat kuota), umur koneksi realtime.
 * - Perbaikan: uji ulang probe, muat ulang halaman, bersihkan cache IndexedDB,
 *   perbaiki counter urutan, cabut sesi juri menggantung.
 * - Panduan error umum beserta solusinya.
 */
import { useCallback, useMemo, useState } from "react";
import {
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  terminate,
} from "firebase/firestore";
import { getAuthClient, getDb, isClient } from "@/lib/firebase";
import { useEventData } from "@/lib/eventContext";
import { useSyncStatus } from "@/lib/syncStatus";
import { repairCounters, revokeSession } from "@/lib/operatorActions";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { friendlyError } from "@/lib/errors";
import type { JudgeSessionDoc, WithId } from "@/lib/types";

const APP_VERSION = "3.0.0";

type Status = "idle" | "running" | "ok" | "fail";
interface ProbeResult {
  status: Status;
  ms?: number;
  detail?: string;
}
type ProbeMap = Record<string, ProbeResult>;

interface SessionRow {
  id: string;
  judgeId?: string;
  confirmed?: boolean;
  lastSeenMs?: number | null;
}

const failHint = (e: unknown): string => {
  const code = (e as { code?: string }).code ?? "";
  const msg = (e as Error).message ?? String(e);
  if (code === "permission-denied")
    return "Rules menolak - kemungkinan Firestore Rules belum di-deploy (npm run deploy:firebase) atau operator nonaktif";
  if (code === "unavailable" || code === "failed-precondition") return "Koneksi ke Firebase bermasalah - cek internet/perangkat";
  if (code === "not-found") return "Dokumen tidak ada (mis. data belum dibuat / event dihapus)";
  return code ? `${code}: ${msg}` : msg;
};

export default function DebugTab({ actor, eventId }: { actor: string; eventId: string }) {
  const { event, judges, sessions } = useEventData();
  const sync = useSyncStatus();
  const modal = useModal();
  const toast = useToast();

  const [probes, setProbes] = useState<ProbeMap>({});
  const [busy, setBusy] = useState(false);

  const authUser = isClient ? getAuthClient().currentUser : null;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "danceeco-650ec";
  const usingEnvKey = Boolean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY);

  const judgeName = useMemo(() => {
    const m = new Map<string, string>();
    for (const j of judges) m.set(j.id, j.name);
    return m;
  }, [judges]);

  const sessionRows: SessionRow[] = useMemo(
    () =>
      (sessions as WithId<JudgeSessionDoc>[]).map((s) => {
        const ls = s.lastSeen;
        return {
          id: s.id,
          judgeId: typeof s.judgeId === "string" ? s.judgeId : undefined,
          confirmed: Boolean(s.confirmed),
          lastSeenMs: ls?.toMillis ? ls.toMillis() : null,
        };
      }),
    [sessions]
  );

  const runProbe = useCallback(
    async (id: string, fn: () => Promise<string>): Promise<void> => {
      setProbes((p) => ({ ...p, [id]: { status: "running" } }));
      const t0 = Date.now();
      try {
        const detail = await fn();
        setProbes((p) => ({ ...p, [id]: { status: "ok", ms: Date.now() - t0, detail } }));
      } catch (e) {
        setProbes((p) => ({ ...p, [id]: { status: "fail", ms: Date.now() - t0, detail: failHint(e) } }));
      }
    },
    []
  );

  const runAll = useCallback(async () => {
    if (!isClient) return;
    const db = getDb();
    setBusy(true);
    await runProbe("auth", async () => {
      const u = getAuthClient().currentUser;
      if (!u) throw new Error("Belum login");
      const provider = u.isAnonymous ? "anonymous (juri)" : u.providerData[0]?.providerId ?? "password";
      return `uid ${u.uid.slice(0, 8)}… · ${provider}`;
    });
    await runProbe("readEvent", async () => {
      const s = await getDoc(doc(db, "events", eventId));
      if (!s.exists()) throw Object.assign(new Error("Event tidak ada"), { code: "not-found" });
      return `event "${s.get("name")}" (kode ${s.get("code")})`;
    });
    await runProbe("readJudges", async () => {
      const s = await getDocs(query(collection(db, "events", eventId, "judges"), limit(1)));
      return `OK - ${s.size} dokumen terbaca (min 1)`;
    });
    await runProbe("readPrivate", async () => {
      const s = await getDoc(doc(db, "events", eventId, "private", "judgePins"));
      return s.exists() ? "OK - dokumen PIN ada" : "Kosong (belum ada juri dibuat)";
    });
    await runProbe("writeProbe", async () => {
      const ref = doc(db, "events", eventId, "private", "_debugProbe");
      await setDoc(ref, { at: serverTimestamp(), by: actor }, { merge: false });
      await deleteDoc(ref);
      return "tulis + hapus OK (path admin-only)";
    });
    await runProbe("readAudit", async () => {
      const s = await getDocs(query(collection(db, "events", eventId, "auditLogs"), orderBy("createdAt", "desc"), limit(1)));
      return `OK - ${s.size} log terbaca`;
    });
    setBusy(false);
  }, [actor, eventId, runProbe]);

  const doClearCache = async () => {
    const ok = await modal.confirm({
      title: "Bersihkan Cache Lokal?",
      message:
        "Cache offline IndexedDB akan dihapus lalu halaman dimuat ulang. Data aman - semua tersimpan di Firebase, cache hanya salinan sementara.",
      danger: true,
      confirmLabel: "Bersihkan & Muat Ulang",
    });
    if (!ok) return;
    try {
      const db = getDb();
      await terminate(db);
      await clearIndexedDbPersistence(db);
    } catch {
      // biarkan reload tetap berjalan walau pembersihan gagal
    }
    window.location.reload();
  };

  const doRepairCounters = async () => {
    try {
      const next = await repairCounters(actor, eventId);
      toast("success", `Counter diperbaiki (kategori ${next.nextCategoryOrder}, peserta ${next.nextParticipantOrder})`);
    } catch (e) {
      toast((e as Error).message.includes("sudah benar") ? "success" : "error", (e as Error).message);
    }
  };

  const doRevoke = async (uid: string, judgeId: string | undefined) => {
    const label = judgeId ? judgeName.get(judgeId) ?? judgeId : uid.slice(0, 8);
    const ok = await modal.confirm({
      title: "Cabut Sesi Juri?",
      message: `Sesi "${label}" akan dihapus dan tablet juri diminta login ulang dengan PIN.`,
      danger: true,
      confirmLabel: "Cabut Sesi",
    });
    if (!ok) return;
    try {
      await revokeSession(actor, eventId, uid, judgeId ?? "-");
      toast("success", "Sesi dicabut");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const syncAge = sync.lastSnapshotAt > 0 ? Math.round((Date.now() - sync.lastSnapshotAt) / 1000) : null;

  const CHIP: Record<Status, string> = {
    idle: "bg-slate-100 text-slate-500",
    running: "bg-amber-50 text-amber-700",
    ok: "bg-emerald-50 text-emerald-700",
    fail: "bg-rose-50 text-rose-700",
  };
  const LABEL: Record<Status, string> = { idle: "belum", running: "…", ok: "OK", fail: "GAGAL" };

  const PROBES: [string, string][] = [
    ["auth", "Login aktif (Auth)"],
    ["readEvent", "Rules: baca event"],
    ["readJudges", "Rules: baca juri"],
    ["readPrivate", "Rules: baca PIN (private)"],
    ["writeProbe", "Rules: tulis & hapus probe"],
    ["readAudit", "Rules: baca audit log"],
  ];

  return (
    <div className="space-y-4">
      {/* Ringkasan sistem */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Ringkasan Sistem</h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Versi aplikasi</dt>
            <dd className="font-bold text-slate-800">v{APP_VERSION}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Proyek Firebase</dt>
            <dd className="font-mono font-bold text-slate-800">{projectId}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Config dari env</dt>
            <dd className="font-bold text-slate-800">{usingEnvKey ? "env Vercel/lokal" : "fallback bawaan"}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Event aktif</dt>
            <dd className="font-bold text-slate-800">{event?.name ?? "-"} <span className="font-mono text-xs text-slate-500">({eventId.slice(0, 8)}…)</span></dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Koneksi realtime</dt>
            <dd className="font-bold text-slate-800">
              {sync.online ? (sync.fromCache ? "cache lokal" : "langsung") : "offline"} · snapshot terakhir{" "}
              {syncAge === null ? "-" : `${syncAge}s lalu`}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-bold uppercase text-slate-500">Tulis tertunda</dt>
            <dd className={`font-bold ${sync.pendingWrites ? "text-amber-600" : "text-emerald-600"}`}>
              {sync.pendingWrites ? "ada (menunggu jaringan)" : "tidak ada"}
            </dd>
          </div>
        </dl>
      </section>

      {/* Probe */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-900">Probe Firestore &amp; Rules</h2>
          <button
            onClick={runAll}
            disabled={busy}
            className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busy ? "Menjalankan…" : "Uji Semua"}
          </button>
        </div>
        <div className="mt-3 divide-y divide-slate-100">
          {PROBES.map(([id, label]) => {
            const r = probes[id] ?? { status: "idle" as Status };
            return (
              <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="text-sm font-semibold text-slate-700">{label}</div>
                <div className="flex items-center gap-2 text-xs">
                  <span className={`rounded-full px-2.5 py-1 font-extrabold ${CHIP[r.status]}`}>{LABEL[r.status]}</span>
                  {r.ms !== undefined && <span className="font-mono text-slate-500">{r.ms} ms</span>}
                </div>
                {r.detail && <div className="w-full text-xs text-slate-500">{r.detail}</div>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Perbaikan */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Aksi Perbaikan</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => window.location.reload()} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold hover:bg-slate-50">
            Muat Ulang Halaman
          </button>
          <button onClick={doClearCache} className="rounded-xl border border-amber-400 bg-amber-50 px-4 py-2.5 text-sm font-bold text-amber-800 hover:bg-amber-100">
            Bersihkan Cache Lokal
          </button>
          <button onClick={doRepairCounters} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-700">
            Perbaiki Counter Urutan
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Semua aksi aman: data asli tersimpan di Firebase; cache lokal hanya salinan offline, dan aksi di sini dicatat ke Audit.
        </p>
      </section>

      {/* Sesi juri */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Sesi Juri Aktif ({sessionRows.length})</h2>
        <p className="mt-1 text-xs text-slate-500">Tablet juri yang tergantung (mis. tablet hilang/ganti perangkat) bisa dicabut di sini.</p>
        {sessionRows.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Tidak ada sesi juri.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {sessionRows.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5">
                <div className="text-sm font-semibold">
                  {s.judgeId ? judgeName.get(s.judgeId) ?? s.judgeId : s.id.slice(0, 8)}
                  <span className="ml-2 text-xs text-slate-400">
                    {s.lastSeenMs ? `terlihat ${Math.max(0, Math.round((Date.now() - s.lastSeenMs) / 1000))}s lalu` : "belum heartbeat"}
                    {s.confirmed ? " · terkonfirmasi" : ""}
                  </span>
                </div>
                <button onClick={() => doRevoke(s.id, s.judgeId)} className="rounded-lg border border-rose-300 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50">
                  Cabut Sesi
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Panduan error */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Panduan Error Umum</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">Gejala / Kode</th>
                <th className="py-2">Solusi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">permission-denied</td>
                <td className="py-2 text-slate-600">Rules belum terpasang/versi lama. Paling cepat: buka <b>/operator</b>, login, lalu pakai panel <b>"Pasang Rules"</b> (tombol Salin Rules → tempel di Firebase Console → Publish). Atau jalankan <code className="rounded bg-slate-100 px-1 font-mono">npm run deploy:firebase</code> dari komputer.</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">auth/operation-not-allowed</td>
                <td className="py-2 text-slate-600">Aktifkan provider <b>Anonymous</b> / <b>Email-Password</b> di Firebase Console → Authentication → Sign-in method.</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">auth/unauthorized-domain</td>
                <td className="py-2 text-slate-600">Tambahkan domain aplikasi (mis. <code className="rounded bg-slate-100 px-1 font-mono">*.vercel.app</code>) di Authentication → Settings → Authorized domains.</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">Data tidak muncul setelah refresh</td>
                <td className="py-2 text-slate-600">Koneksi lag saat refresh - tombol &quot;Bersihkan Cache Lokal&quot; di atas lalu login ulang.</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">Juri tidak bisa login PIN</td>
                <td className="py-2 text-slate-600">Pastikan juri <b>aktif</b> dan PIN benar (tab Juri → Reset PIN), lalu cabut sesi lama di atas.</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-mono text-xs font-bold text-rose-700">Nomor urut kembali ke 1</td>
                <td className="py-2 text-slate-600">Gunakan &quot;Perbaiki Counter Urutan&quot; di atas - nilai dihitung ulang dari data nyata.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
