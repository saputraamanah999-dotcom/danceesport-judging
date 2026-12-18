"use client";

import { useEventData } from "@/lib/eventContext";

function fmtTime(t: { seconds?: number } | undefined): string {
  if (!t?.seconds) return "-";
  return new Date(t.seconds * 1000).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "medium" });
}

export default function AuditTab() {
  const { auditLogs } = useEventData();

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <h2 className="text-base font-extrabold text-slate-900">Audit Log</h2>
        <p className="mt-1 text-xs text-slate-500">
          150 kejadian terakhir: siapa, kapan, apa, nilai sebelum/sesudah. Tidak bisa diedit/dihapus oleh siapa pun.
        </p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase text-slate-500">
              <th className="px-3 py-2.5">Waktu</th>
              <th className="px-3 py-2.5">Aktor</th>
              <th className="px-3 py-2.5">Aksi</th>
              <th className="px-3 py-2.5">Detail</th>
            </tr>
          </thead>
          <tbody>
            {auditLogs.map((log) => (
              <tr key={log.id} className="border-b border-slate-100 align-top">
                <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{fmtTime(log.createdAt as unknown as { seconds?: number })}</td>
                <td className="px-3 py-2 font-semibold text-slate-700">{log.actor}</td>
                <td className="px-3 py-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-bold text-slate-700">{log.action}</span>
                </td>
                <td className="px-3 py-2 text-slate-600">{log.detail}</td>
              </tr>
            ))}
            {auditLogs.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-sm text-slate-500">
                  Belum ada aktivitas tercatat.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
