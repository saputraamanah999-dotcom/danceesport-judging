/**
 * Normalisasi nama kategori - dipakai untuk mencegah kembar tak sengaja
 * dan untuk membentuk groupKey (kategori kembar nama = SATU hasil gabungan).
 * Aturan: trim, lowercase, spasi tunggal, tanda baca dibuang.
 */
export function normalizeName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim();
}

/** groupKey default = nama ternormalisasi (kategori dengan nama sama otomatis satu grup). */
export function groupKeyFor(name: string): string {
  return normalizeName(name);
}
