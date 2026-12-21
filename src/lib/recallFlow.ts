/**
 * v4.1.0 FITUR 1: logika TANDA RAGU ronde pilih-lolos (murni + unit test).
 * Tiga status per peserta: TERPILIH (hijau) / RAGU (abu + "?") / NETRAL.
 * RAGU tidak ikut terkirim (setara tidak dipilih) dan tidak menghabiskan kuota.
 */

export interface RecallState {
  /** Bib terpilih (hijau) — yang ikut terkirim. */
  selected: string[];
  /** Bib ditandai RAGU — hanya catatan juri, bukan pilihan. */
  doubt: string[];
}

export interface TapRecallResult {
  next: RecallState;
  /** Perubahan terjadi bila changed. */
  changed: boolean;
  /** "full" = kuota penuh saat mencoba memilih: UI masuk mode TUKAR. */
  notice?: "full";
}

/** Ketukan NORMAL pada kartu peserta (bukan mode "?").
 *  - hijau -> lepas pilihan (netral; RAGU lama ikut dihapus).
 *  - ragu/netral -> pilih (cek kuota). RAGU otomatis dihapus saat jadi hijau.
 *  - kuota penuh & kartu ragu -> notice "full": UI minta kartu hijau utk DITUKAR. */
export function tapRecallBib(state: RecallState, bib: string, quota: number): TapRecallResult {
  const sel = state.selected.filter((b) => b !== bib);
  const doub = state.doubt.filter((b) => b !== bib);
  if (state.selected.includes(bib)) {
    return { next: { selected: sel, doubt: doub }, changed: true }; // lepas pilihan
  }
  if (quota > 0 && state.selected.length >= quota) {
    if (state.doubt.includes(bib)) return { next: state, changed: false, notice: "full" }; // mulai TUKAR
    return { next: state, changed: false, notice: "full" };
  }
  return { next: { selected: [...sel, bib], doubt: doub }, changed: true };
}

/** Ketukan dalam MODE "?" pada kartu peserta.
 *  - netral/hijau -> jadi RAGU (jika hijau, pilihan dilepas; RAGU tak pakai kuota).
 *  - ragu -> kembali netral (bukan hijau — aman dari kuota). */
export function tapDoubtBib(state: RecallState, bib: string): RecallState {
  const sel = state.selected.filter((b) => b !== bib);
  if (state.doubt.includes(bib)) {
    return { selected: sel, doubt: state.doubt.filter((b) => b !== bib) };
  }
  return { selected: sel, doubt: [...state.doubt, bib] };
}

/** Langkah TUKAR saat kuota penuh: kartu RAGU jadi HIJAU, kartu HIJAU yang
 *  ditukar jadi RAGU. Sesuai permintaan: tanpa hapus-dulu, cukup ketukan. */
export function swapDoubtWithSelected(state: RecallState, doubtBib: string, selectedBib: string): RecallState {
  if (!state.doubt.includes(doubtBib) || !state.selected.includes(selectedBib)) return state;
  return {
    selected: [...state.selected.filter((b) => b !== selectedBib), doubtBib],
    doubt: [...state.doubt.filter((b) => b !== doubtBib), selectedBib],
  };
}
