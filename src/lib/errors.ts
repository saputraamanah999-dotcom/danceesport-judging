/**
 * Pesan error dalam bahasa manusia (Supabase v4.0).
 * Supabase tidak punya kuota baca harian seperti Firestore — masalah paling umum
 * adalah tabel belum dibuat (DDL belum dijalankan) atau jaringan.
 */
export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (/relation .* does not exist|PGRST205|schema cache/i.test(raw)) {
    return "Tabel database belum terbaca. Bila SQL setup SUDAH dijalankan: ini cache API Supabase yang belum segar — tunggu ±1 menit, lalu tekan ⟳ Muat Ulang atau coba lagi. Bila belum: jalankan supabase_setup.sql sekali di Dashboard → SQL Editor (tombol Salin SQL Setup ada di tab Debug)."
  }
  if (/permission denied|row-level security|42501/i.test(raw)) {
    return "Akses ditolak oleh keamanan (RLS). Pastikan sudah masuk sebagai operator (admin) atau juri dengan sesi aktif.";
  }
  if (/Failed to fetch|fetch failed|network|ERR_/i.test(raw)) {
    return "Koneksi internet bermasalah atau Supabase tidak terjangkau. Coba lagi sebentar.";
  }
  if (/duplicate key|unique constraint|23505/i.test(raw)) {
    return "Data ganda ditolak (no. dada/kode sudah dipakai). Periksa lagi.";
  }
  return raw || "Terjadi kesalahan tak terduga.";
}
