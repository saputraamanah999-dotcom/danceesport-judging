"use client";

import { useEffect, type ReactNode } from "react";
import { useAntiCopy } from "@/hooks/useAntiCopy";
import { ToastProvider } from "./Toast";
import { ModalProvider } from "./Modal";
import { WatermarkFooter } from "./WatermarkFooter";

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
          <footer className="no-print px-5 pb-7 pt-2">
            <WatermarkFooter />
          </footer>
        </div>
      </ModalProvider>
    </ToastProvider>
  );
}
