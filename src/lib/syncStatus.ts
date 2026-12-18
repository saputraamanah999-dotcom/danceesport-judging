"use client";

/**
 * Status sinkronisasi global untuk header aplikasi.
 * Diisi oleh setiap listener onSnapshot (useLiveQuery) - tanpa polling.
 */
import { useEffect, useSyncExternalStore } from "react";

export interface SyncStatus {
  online: boolean;
  fromCache: boolean;
  pendingWrites: boolean;
  /** Timestamp (ms) snapshot onSnapshot terakhir - dipakai panel Debug. */
  lastSnapshotAt: number;
}

let state: SyncStatus = { online: true, fromCache: false, pendingWrites: false, lastSnapshotAt: 0 };
const subs = new Set<() => void>();

function emit() {
  for (const fn of subs) fn();
}

export function reportSnapshotMeta(fromCache: boolean, pendingWrites: boolean) {
  // Selalu catat waktu snapshot terakhir (panel Debug menampilkan umur koneksi realtime)
  state = { ...state, fromCache, pendingWrites, lastSnapshotAt: Date.now() };
  emit();
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  const on = () => { state = { ...state, online: true }; emit(); };
  const off = () => { state = { ...state, online: false }; emit(); };
  window.addEventListener("online", on);
  window.addEventListener("offline", off);
  if (!navigator.onLine) off();
  return () => {
    subs.delete(cb);
    window.removeEventListener("online", on);
    window.removeEventListener("offline", off);
  };
}

function getSnapshot(): SyncStatus {
  return state;
}

export function useSyncStatus(): SyncStatus {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return s;
}
