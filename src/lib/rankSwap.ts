/**
 * BAGIAN 1 (v4.0.9): logika TAP-SWAP peringkat babak Final.
 * Murni & tanpa dependensi supaya mudah diuji unit. Dipakai dua kali:
 * - tap tombol peringkat di panel (tap-swap)
 * - geser/long-press kartu peserta ke kartu lain (drag-swap)
 * Keduanya memakai fungsi yang sama agar hasilnya konsisten.
 *
 * Aturan peringkat: UNIK — satu nomor hanya milik satu peserta.
 * applyRankPick(ranking, bib, r):
 * - r belum dipakai                -> bib dapat r (peringkat lama bib kosong).
 * - r dipakai peserta B, bib sudah -> TUKAR: bib=r, B=peringkat lama bib.
 * - r dipakai peserta B, bib kosong-> bib=r, B jadi kosong.
 */

/** Pilih/tukar peringkat `r` untuk peserta `bib`. Tidak mengubah input. */
export function applyRankPick(
  ranking: Record<string, number>,
  bib: string,
  r: number
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [b, rr] of Object.entries(ranking)) {
    if (b !== bib && rr !== r) next[b] = rr;
  }
  const ownOld = ranking[bib];
  const other = Object.entries(ranking).find(([b, rr]) => b !== bib && rr === r);
  if (other && typeof ownOld === "number") next[other[0]] = ownOld; // tukar posisi
  next[bib] = r;
  return next;
}

/** Kosongkan peringkat satu peserta (peserta lain tidak terpengaruh). */
export function removeRankAt(
  ranking: Record<string, number>,
  bib: string
): Record<string, number> {
  const next = { ...ranking };
  delete next[bib];
  return next;
}

/** Geser peringkat dari kartu `fromBib` ke kartu `toBib` (drag-swap).
 *  Sama dengan applyRankPick(toBib, peringkat fromBib) — konsisten dgn tap. */
export function dragRankTo(
  ranking: Record<string, number>,
  fromBib: string,
  toBib: string
): Record<string, number> {
  const src = ranking[fromBib];
  if (typeof src !== "number" || fromBib === toBib) return ranking;
  return applyRankPick(ranking, toBib, src);
}

/** v4.1.2: geser peringkat NAIK/TURUN dari tangga Urutan Peringkat (tombol ▲▼
 *  atau ketuk baris tujuan). Peringkat sumber wajib sudah ada; targetRank di luar
 *  1..slotCount -> tanpa perubahan. Target terisi -> TUKAR posisi; kosong -> PINDAH
 *  (slot lama menjadi kosong). Murni, tidak mengubah input. */
export function moveRankTo(
  ranking: Record<string, number>,
  bib: string,
  targetRank: number,
  slotCount: number
): Record<string, number> {
  const src = ranking[bib];
  if (typeof src !== "number") return ranking;
  if (targetRank === src) return ranking;
  if (!Number.isInteger(targetRank) || targetRank < 1 || targetRank > slotCount) return ranking;
  return applyRankPick(ranking, bib, targetRank);
}
