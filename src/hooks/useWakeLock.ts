"use client";

/** Wake Lock: layar tablet juri tidak tidur selama sesi penilaian. */
import { useCallback, useEffect, useRef, useState } from "react";

type Sentinel = {
  release: () => Promise<void>;
  released: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
} | null;

export function useWakeLock(): { active: boolean; toggle: () => Promise<void>; error: string | null } {
  const sentinel = useRef<Sentinel>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const acquire = useCallback(async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } };
      if (!nav.wakeLock) {
        setError("Perangkat tidak mendukung Wake Lock");
        return;
      }
      const s = (await nav.wakeLock.request("screen")) as NonNullable<Sentinel>;
      sentinel.current = s;
      setActive(true);
      s.addEventListener?.("release", () => setActive(false));
    } catch {
      setError("Wake Lock gagal diaktifkan");
    }
  }, []);

  const release = useCallback(async () => {
    try {
      await sentinel.current?.release();
    } catch {
      /* abaikan */
    }
    sentinel.current = null;
    setActive(false);
  }, []);

  const toggle = useCallback(async () => {
    if (sentinel.current && !sentinel.current.released) await release();
    else await acquire();
  }, [acquire, release]);

  useEffect(() => {
    void acquire();
    const onVis = () => {
      if (document.visibilityState === "visible" && !sentinel.current) void acquire();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { active, toggle, error };
}

/** Mode layar penuh untuk tablet juri. */
export function useFullscreen(): { active: boolean; toggle: () => Promise<void> } {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const onChange = () => setActive(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggle = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* diabaikan (mis. iframe tanpa izin) */
    }
  }, []);

  return { active, toggle };
}
