"use client";

/**
 * Hook realtime berbasis onSnapshot (satu listener per collection/dokumen).
 * Menyediakan data, status loading, fromCache, dan hasPendingWrites untuk header.
 * Semua query dibangun lazy (hanya di klien) agar aman untuk SSR Next.js.
 */
import { useEffect, useMemo, useState } from "react";
import {
  collection,
  onSnapshot,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
  type Query,
} from "firebase/firestore";
import { getDb, isClient } from "./firebase";
import { reportSnapshotMeta } from "./syncStatus";
import type { WithId } from "./types";

export interface LiveQuery<T> {
  data: WithId<T>[];
  loading: boolean;
  fromCache: boolean;
  pending: boolean;
  error: Error | null;
}

const EMPTY = { data: [] as never, loading: false, fromCache: false, pending: false, error: null };

export function useLiveQuery<T = DocumentData>(q: Query<DocumentData> | null): LiveQuery<T> {
  const [state, setState] = useState<LiveQuery<T>>({ data: [], loading: q != null, fromCache: false, pending: false, error: null });

  useEffect(() => {
    if (!q) {
      setState({ ...EMPTY } as LiveQuery<T>);
      return;
    }
    let alive = true;
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (!alive) return;
        reportSnapshotMeta(snap.metadata.fromCache, snap.metadata.hasPendingWrites);
        setState({
          data: snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as WithId<T>[],
          loading: false,
          fromCache: snap.metadata.fromCache,
          pending: snap.metadata.hasPendingWrites,
          error: null,
        });
      },
      (err) => {
        if (!alive) return;
        setState((s) => ({ ...s, loading: false, error: err }));
      }
    );
    return () => {
      alive = false;
      unsub();
    };
  }, [q]);

  return state;
}

export interface LiveDoc<T> {
  data: (WithId<T> & { id: string }) | null;
  loading: boolean;
  fromCache: boolean;
  pending: boolean;
  error: Error | null;
}

export function useLiveDoc<T = DocumentData>(ref: DocumentReference<DocumentData> | null): LiveDoc<T> {
  const [state, setState] = useState<LiveDoc<T>>({ data: null, loading: ref != null, fromCache: false, pending: false, error: null });

  useEffect(() => {
    if (!ref) {
      setState({ data: null, loading: false, fromCache: false, pending: false, error: null });
      return;
    }
    let alive = true;
    const unsub = onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snap) => {
        if (!alive) return;
        reportSnapshotMeta(snap.metadata.fromCache, snap.metadata.hasPendingWrites);
        setState({
          data: snap.exists() ? ({ id: snap.id, ...(snap.data() as object) } as WithId<T>) : null,
          loading: false,
          fromCache: snap.metadata.fromCache,
          pending: snap.metadata.hasPendingWrites,
          error: null,
        });
      },
      (err) => {
        if (!alive) return;
        setState((s) => ({ ...s, loading: false, error: err }));
      }
    );
    return () => {
      alive = false;
      unsub();
    };
  }, [ref]);

  return state;
}

/** Pembantu: referensi collection dengan guard SSR (path dipisah '/'). */
export function useCollectionRef(path: string | null): CollectionReference<DocumentData> | null {
  return useMemo(
    () => (path && isClient ? collection(getDb(), path) : null),
    [path]
  );
}
