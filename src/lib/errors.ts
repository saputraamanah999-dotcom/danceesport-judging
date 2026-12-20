/**
 * Pesan error dalam bahasa manusia (Supabase v4.0.3).
 * Prioritas: PGRST204 (kolom tak cocok) beda dari PGRST205 (tabel/cache).
 * Error tak terduga menyertakan potongan pesan mentah supaya mudah dilaporkan.
 */
/** Error aturan bisnis (validasi aplikasi) — pesannya final, tanpa akhiran teknis. */
export class BizError extends Error {}

export function friendlyError(e: unknown): string {
  if (e instanceof BizError) return e.message;
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (/PGRST204|Could not find the .* column/i.test(raw)) {
    return `Nama kolom tidak cocok dengan database (versi aplikasi lama). Tarik-turun untuk memuat versi baru, lalu coba lagi. Detail: ${raw.slice(0, 140)}`;
  }
  if (/relation .* does not exist|PGRST205|schema cache/i.test(raw)) {
    return "Tabel database belum terbaca. Bila SQL setup SUDAH dijalankan: ini cache API Supabase yang belum segar — tunggu ±1 menit, lalu tekan ⟳ Muat Ulang atau coba lagi. Bila belum: jalankan supabase_setup.sql sekali di Dashboard → SQL Editor (tombol Salin SQL Setup ada di tab Debug).";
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
  if (/date\/time|invalid input syntax for type date/i.test(raw)) {
    return "Format tanggal tidak dikenal. Kosongkan tanggal atau isi ulang, lalu simpan.";
  }
  return raw ? `${raw.slice(0, 180)} (kode tak dikenal — screenshot layar ini bila berulang)` : "Terjadi kesalahan tak terduga.";
}
