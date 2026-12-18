"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

type ToastType = "success" | "error" | "info" | "warn";
interface ToastItem {
  id: number;
  type: ToastType;
  msg: string;
}

const ToastCtx = createContext<(type: ToastType, msg: string) => void>(() => undefined);

export function useToast() {
  return useContext(ToastCtx);
}

const STYLES: Record<ToastType, string> = {
  success: "border-emerald-300 bg-emerald-50 text-emerald-800",
  error: "border-red-300 bg-red-50 text-red-800",
  info: "border-blue-300 bg-blue-50 text-blue-800",
  warn: "border-amber-300 bg-amber-50 text-amber-800",
};

const ICONS: Record<ToastType, string> = { success: "OK", error: "!", info: "i", warn: "!" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const push = useCallback((type: ToastType, msg: string) => {
    seq.current += 1;
    const id = seq.current;
    setItems((s) => [...s, { id, type, msg }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 3600);
  }, []);

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed left-1/2 top-3 z-[400] flex w-[min(480px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold shadow-lg ${STYLES[t.type]}`}
          >
            <span className="mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-md bg-white/70 text-xs font-extrabold">
              {ICONS[t.type]}
            </span>
            <span className="leading-snug">{t.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
