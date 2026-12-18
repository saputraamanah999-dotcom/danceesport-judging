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
}

let state: SyncStatus = { online: true, fromCache: false, pendingWrites: false };
const subs = new Set<() => void>();

function emit() {
  for (const fn of subs) fn();
}

export function reportSnapshotMeta(fromCache: boolean, pendingWrites: boolean) {
  let changed = false;
  if (state.fromCache !== fromCache) { state = { ...state, fromCache }; changed = true; }
  if (state.pendingWrites !== pendingWrites) { state = { ...state, pendingWrites }; changed = true; }
  if (changed) emit();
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
