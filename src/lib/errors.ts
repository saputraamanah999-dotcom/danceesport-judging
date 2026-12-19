/**
 * Pesan error Firestore dalam bahasa manusia. Kasus paling penting:
 * "Quota exceeded" (resource-exhausted) = kuota HARIAN paket gratis Spark habis
 * (50.000 baca + 20.000 tulis per hari). Data realtime berhenti sampai kuota
 * direset (tengah malam WIB) ATAU project di-upgrade ke paket Blaze di Firebase
 * Console (tanpa perlu ubah kode).
 */
export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (/quota|resource-exhausted/i.test(raw)) {
    return "Kuota harian Firebase habis (paket gratis Spark: 50.000 baca + 20.000 tulis per hari). Realtime & penulisan berhenti sampai kuota direset tengah malam WIB — atau upgrade ke paket Blaze di Firebase Console agar tak terbatas kuota gratis. Tidak ada data yang hilang.";
  }
  if (/permission-denied|missing or insufficient permissions/i.test(raw)) {
    return "Akses ditolak Firestore Rules (permission-denied). Periksa rules sesuai snippet di tab Debug.";
  }
  if (/unavailable|network|failed to fetch/i.test(raw)) {
    return "Koneksi internet bermasalah atau Firebase sedang tidak tersedia. Coba lagi sebentar.";
  }
  return raw || "Terjadi kesalahan tak terduga.";
}
