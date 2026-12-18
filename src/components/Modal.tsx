"use client";

/**
 * Pengganti window.confirm/prompt: modal UI milik aplikasi.
 * confirm(opts) -> Promise<boolean>; prompt(opts) -> Promise<string|null>; alert(opts).
 */
import { createContext, useContext, useRef, useState, type ReactNode } from "react";

interface ModalOptions {
  title: string;
  message?: string;
  placeholder?: string;
  initial?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  multiline?: boolean;
}

type ModalKind = "confirm" | "prompt" | "alert";

interface PendingModal {
  kind: ModalKind;
  opts: ModalOptions;
  resolve: (v: boolean | string | null) => void;
}

interface ModalApi {
  confirm: (opts: ModalOptions) => Promise<boolean>;
  prompt: (opts: ModalOptions) => Promise<string | null>;
  alert: (opts: ModalOptions) => Promise<void>;
}

const ModalCtx = createContext<ModalApi>({
  confirm: async () => false,
  prompt: async () => null,
  alert: async () => undefined,
});

export function useModal(): ModalApi {
  return useContext(ModalCtx);
}

export function ModalProvider({ children }: { children: ReactNode }) {
  const [modal, setModal] = useState<PendingModal | null>(null);
  const [value, setValue] = useState("");
  const queue = useRef<PendingModal[]>([]);

  const open = (kind: ModalKind, opts: ModalOptions): Promise<boolean | string | null> => {
    return new Promise((resolve) => {
      const item: PendingModal = { kind, opts, resolve };
      if (modal) {
        queue.current.push(item);
        return;
      }
      setValue(opts.initial ?? "");
      setModal(item);
    });
  };

  const api: ModalApi = {
    confirm: (o) => open("confirm", o).then((v) => v === true),
    prompt: (o) => open("prompt", o).then((v) => (typeof v === "string" ? v : null)),
    alert: async (o) => {
      await open("alert", o);
    },
  };

  const close = (result: boolean | string | null) => {
    modal?.resolve(result);
    setModal(null);
    const next = queue.current.shift();
    if (next) {
      setValue(next.opts.initial ?? "");
      setModal(next);
    }
  };

  return (
    <ModalCtx.Provider value={api}>
      {children}
      {modal && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className={`text-lg font-extrabold ${modal.opts.danger ? "text-red-700" : "text-slate-900"}`}>
              {modal.opts.title}
            </h3>
            {modal.opts.message && (
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">{modal.opts.message}</p>
            )}
            {modal.kind === "prompt" && (
              modal.opts.multiline ? (
                <textarea
                  autoFocus
                  className="mt-3 w-full rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm font-medium outline-none focus:border-brand-600"
                  rows={6}
                  placeholder={modal.opts.placeholder}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              ) : (
                <input
                  autoFocus
                  className="mt-3 w-full rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm font-semibold outline-none focus:border-brand-600"
                  placeholder={modal.opts.placeholder}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              )
            )}
            <div className="mt-4 flex justify-end gap-2">
              {modal.kind !== "alert" && (
                <button
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  onClick={() => close(modal.kind === "confirm" ? false : null)}
                >
                  {modal.opts.cancelLabel ?? "Batal"}
                </button>
              )}
              <button
                className={`rounded-lg px-4 py-2 text-sm font-bold text-white ${
                  modal.opts.danger
                    ? "bg-red-600 hover:bg-red-700"
                    : "bg-brand-600 hover:bg-brand-700"
                }`}
                onClick={() => {
                  if (modal.kind === "confirm") close(true);
                  else if (modal.kind === "prompt") close(value);
                  else close(true);
                }}
              >
                {modal.opts.confirmLabel ?? "OK"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalCtx.Provider>
  );
}
