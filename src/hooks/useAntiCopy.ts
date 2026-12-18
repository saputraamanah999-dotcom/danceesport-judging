"use client";

/**
 * Proteksi anti-salin global (semua halaman).
 * - Blokir contextmenu, copy, cut, selectstart, dragstart di luar kolom input.
 * - Desktop: blokir Ctrl/Cmd + C, X, A, U, S, P di luar kolom input.
 *   (Ctrl+P diblokir untuk mencegah print-screen salin; tombol "Cetak" aplikasi
 *   memanggil window.print() langsung dan tetap berfungsi.)
 * - CSS user-select:none ada di globals.css; input/textarea/contenteditable tetap
 *   bisa mengetik & menempel (bulk import peserta).
 *
 * CATATAN: ini pencegahan di sisi tampilan. Screenshot dan DevTools tidak bisa dicegah.
 */
import { useEffect } from "react";

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
}

export function useAntiCopy(): void {
  useEffect(() => {
    const stop = (e: Event) => {
      if (!isEditable(e.target)) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && ["c", "x", "a", "u", "s", "p"].includes(e.key.toLowerCase())) {
        e.preventDefault();
      }
    };
    document.addEventListener("contextmenu", stop);
    document.addEventListener("copy", stop);
    document.addEventListener("cut", stop);
    document.addEventListener("selectstart", stop);
    document.addEventListener("dragstart", stop);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", stop);
      document.removeEventListener("copy", stop);
      document.removeEventListener("cut", stop);
      document.removeEventListener("selectstart", stop);
      document.removeEventListener("dragstart", stop);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
}
