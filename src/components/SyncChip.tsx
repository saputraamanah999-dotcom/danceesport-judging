"use client";

import { useSyncStatus } from "@/lib/syncStatus";

/** Chip status koneksi + hasPendingWrites untuk header semua layar. */
export function SyncChip({ dark = true }: { dark?: boolean }) {
  const s = useSyncStatus();
  const color = !s.online || s.fromCache ? "bg-amber-400" : s.pendingWrites ? "bg-blue-400" : "bg-emerald-400";
  const label = !s.online
    ? "Offline"
    : s.fromCache
      ? "Menyambung ulang..."
      : s.pendingWrites
        ? "Menyimpan..."
        : "Terhubung realtime";
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${
        dark ? "bg-white/10 text-white ring-1 ring-white/20" : "bg-slate-100 text-slate-700 ring-1 ring-slate-300"
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      {label}
    </span>
  );
}
