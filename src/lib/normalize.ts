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

/**
 * Bandingkan no. dada SECARA NUMERIK bila keduanya angka (1, 2, 3, … 10, 42 —
 * BUKAN urut teks 1, 10, 2, 3). No. dada non-angka (mis. "A1") fallback urut teks.
 * Memperbaiki bug tampilan hasil "1, 10, 2, 3, …".
 */
export function compareBibs(a: string, b: string): number {
  const na = parseInt(a, 10);
  const nb = parseInt(b, 10);
  const numA = Number.isFinite(na) && String(na) === a.trim();
  const numB = Number.isFinite(nb) && String(nb) === b.trim();
  if (numA && numB) return na - nb;
  if (numA) return -1;
  if (numB) return 1;
  return a.localeCompare(b, "id", { numeric: true });
}

/** Urutan peserta stabil: field `order` dulu (fallback numerik bila hilang/NaN), lalu no. dada. */
export function compareParticipants(a: { order?: number | null; bib: string }, b: { order?: number | null; bib: string }): number {
  const oa = Number.isFinite(a.order) ? (a.order as number) : null;
  const ob = Number.isFinite(b.order) ? (b.order as number) : null;
  if (oa !== null && ob !== null && oa !== ob) return oa - ob;
  if (oa !== null) return -1;
  if (ob !== null) return 1;
  return compareBibs(a.bib, b.bib);
}
