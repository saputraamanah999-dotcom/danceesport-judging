# Dancesport E-Judging — v4.0 (Supabase)

Aplikasi penjurian dansa realtime: **Next.js + Supabase (PostgreSQL + Realtime)**.
Pengganti total Firebase (v3) — tanpa kuota baca harian, realtime via postgres_changes.

## Setup Sekali Jalan (wajib, ~2 menit)

1. **Buat struktur database**: buka `supabase_setup.sql` (atau tombol "Salin SQL Setup" di
   aplikasi, tab Debug) → Supabase Dashboard → **SQL Editor** → New query → tempel → **Run**.
2. **Aktifkan login juri anonim**: Dashboard → Authentication → Sign In / Up →
   **Anonymous sign-ins: ON**.
3. **Buat akun operator**: buka halaman `/operator` → "Belum punya akun? Daftar di sini".
   Akun PERTAMA otomatis menjadi admin. (Kalau perlu verifikasi email, matikan
   "Confirm email" di Authentication → Sign In / Up, atau konfirmasi lewat email.)

## Environment Variables (Vercel otomatis via integrasi Supabase)

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (kunci publishable — aman dibundel)

Secret key TIDAK dibutuhkan aplikasi dan TIDAK boleh di-commit.

## Fitur utama

- Operator: event, juri+PIN, kategori (impor 117 katalog), peserta (impor massal +
  tombol **Salin Peserta** antar kategori), ronde & eliminasi (RPC atomik),
  otomatisasi ON/OFF (gugur otomatis + lanjutkan otomatis dengan hitung mundur 5 detik),
  monitor realtime, hasil & rekap, cetak A4, publikasi layar publik /live.
- Juri: login kode lomba + nomor juri (+PIN opsional), recall peringkat, multi-dance,
  autosave + cadangan perangkat, suara terkunci.
- Nomor urut peserta 1..n per kategori; urutan no. dada selalu numerik (1,2,…,10,42).
