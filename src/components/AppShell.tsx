"use client";

import { useEffect, type ReactNode } from "react";
import { useAntiCopy } from "@/hooks/useAntiCopy";
import { ToastProvider } from "./Toast";
import { ModalProvider } from "./Modal";

export function AppShell({ children }: { children: ReactNode }) {
  useAntiCopy();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const t = setTimeout(() => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  return (
    <ToastProvider>
      <ModalProvider>
        <div className="flex min-h-screen flex-col">
          <div className="flex-1">{children}</div>
          {/* Watermark kredit (sama seperti aplikasi lama, di bagian bawah) */}
          <footer className="no-print px-5 pb-7 pt-2 text-center text-[0.78rem] text-slate-500">
            <span className="font-extrabold text-slate-600">
              I Gede Yudi Septian Permana, S.Or., M.Pd
            </span>
            <span className="mx-1.5 opacity-50">&bull;</span>
            <span>
              Cloud Firestore Real-Time &mdash; <span className="font-mono">danceeco-650ec</span>
            </span>
          </footer>
        </div>
      </ModalProvider>
    </ToastProvider>
  );
}
