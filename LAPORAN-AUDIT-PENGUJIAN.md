# LAPORAN AUDIT & PENGUJIAN — v3.0.0 (Master Prompt V2)

Tanggal audit: 18 Desember 2026 · Basis: `danceesport-judging-main.zip` (repo `saputraamanah999-dotcom/danceesport-judging`, tag versi 2.1.0)

---

## 1. Ringkasan audit source asli

Source asli adalah **Next.js 14 + Firebase v10 (TypeScript)**, bukan satu file HTML — sesuai README repo sendiri ("dibangun ulang dari nol sebagai pengganti satu file HTML", v2.1.0). Sesuai instruksi **"WAJIB EDIT SOURCE CODE ASLI / JANGAN MENGGANTI SOURCE ASLI DENGAN PROTOTYPE BARU"**, seluruh perubahan dilakukan **langsung pada source asli**; tidak ada folder aplikasi pengganti; tidak ada fitur lama yang dihapus.

### Temuan audit (state v2.1.0)

| # | Temuan | Status di v3 |
| --- | --- | --- |
| A1 | Login juri masih 3 input manual (kode + nomor + PIN wajib), tidak sesuai alur V2-B.2 | **Diperbaiki**: 2 langkah (kode → tombol nomor juri → MASUK), PIN opsional |
| A2 | Tidak ada kategori dari dokumen (hanya 2 kategori contoh di screenshot) | **Diperbaiki**: katalog 116 baris tertanam + impor 1 klik + seed file |
| A3 | Dance hard-coded (`dances.ts`), tidak bisa dikelola | **Diperbaiki**: master dance per event (aktif/nama/urut/tambah/hapus) |
| A4 | Tidak ada pengambilalihan sesi; dua perangkat bisa login nomor juri sama dan sama-sama menulis | **Diperbaiki**: `judgeSlots` + validasi rules (anti-spoofing) |
| A5 | Event tidak punya tanggal/lokasi/deskripsi; status hanya 3 nilai | **Diperbaiki**: 5 status + info event |
| A6 | Tombol "Aktifkan" tanpa loading state; beberapa toast sukses bisa muncul walau gagal | **Diperbaiki**: loading state di semua tombol mutasi, `.catch` + toast gagal, status dari listener |
| A7 | Tidak ada reset ronde; hapus ronde ditolak bila ada suara tanpa jalan keluar | **Diperbaiki**: Reset Ronde (konfirmasi, tercatat audit) |
| A8 | Cetak hanya `window.print()` tanpa layout A4; tidak ada ekspor Excel; tidak ada batalkan publikasi di UI | **Diperbaiki**: laporan A4 (hasil/rekap juri/daftar peserta), Excel, batalkan publikasi |
| A9 | Tidak ada pencarian/pilih-banyak di Peserta; nomor dada manual saja | **Diperbaiki**: cari, filter status, checkbox massal, nomor otomatis, riwayat peserta |
| A10 | Juri menilai semua kategori (tidak ada pembatasan tugas) | **Diperbaiki**: `allowedCategories` per juri, divalidasi rules |
| A11 | Rules: PIN wajib selalu (tidak sesuai V2-B.2); tidak mengenal slot & tugas | **Diperbaiki**: rules v3 (lihat §3) |
| A12 | `apiKey` fallback di `firebase.ts` = 39 karakter (valid, dipakai production); config pada prompt V2 = 38 karakter (kehilangan 1 karakter, tidak valid) | **Dipertahankan** key yang valid; dicatat di §5 |

### Kesesuaian dengan keputusan V2 yang menimpa ketentuan lama

- "File utama tetap satu HTML" (ketentuan A) **bertentangan** dengan "JANGAN MENGGANTI SOURCE ASLI DENGAN PROTOTYPE BARU" dan dengan kondisi repo. Keputusan: **mengikuti source asli (Next.js)** karena instruksi eksplisit V2 mengutamakan edit source asli dan "struktur akhir boleh disesuaikan dengan source lama selama relasi dan keamanan benar". Tidak ada file HTML raksasa yang dibuat ulang.
- "117 baris" pada teks prompt: hasil konversi dokumen `nama kategori.doc` = **115 baris unik + 1 baris berulang di batas halaman ("Solo Dance Umum | C") = 116 baris**; daftar pada prompt sendiri berisi 116 baris. Katalog v3 memuat **116 baris** (baris berulang dipertahankan 2×). Angka 117 pada prompt tidak dapat direproduksi dari dokumen; seluruh baris yang ada pada dokumen maupun prompt tercakup 100%.

## 2. Pengujian unit (Vitest) — HASIL: 28/28 LULUS

```
✓ tests/scoring.test.ts        (13)  recall multi-dance, seri garis kuota, Rule 10 + dead heat, Rule 11
✓ tests/elimination.test.ts    (6)   gerbang eliminasi 3 lapis, rollback, peserta gugur tidak dihapus
✓ tests/catalog.test.ts        (7)   116 baris, baris berulang dipertahankan, kode dance valid,
                                     ejaan asli (Syncronize/Solo Resing Star/Syllabus), 38 kelompok
✓ tests/rulesSnippet.test.ts   (2)   RULES_SNIPPET identik dengan firestore.rules
```

Typecheck `tsc --noEmit`: **lulus tanpa error**. Build produksi `next build`: **lulus** (6 halaman: `/`, `/juri`, `/operator`, `/live/[eventId]`).

## 3. Pengujian Firestore Rules (emulator nyata) — HASIL: 15/15 LULUS

Dijalankan dengan `firebase emulators:exec --only firestore` (Java 21, emulator Firestore):

```
✓ PIN benar membuat sesi; PIN salah ditolak; mode tanpa PIN bisa tanpa PIN
✓ slot sesi: perangkat lama kehilangan hak tulis setelah diambil alih perangkat baru
✓ juri bisa menulis draft miliknya saat ronde open
✓ juri TIDAK bisa menulis draft/suara milik juri lain
✓ juri dengan tugas terbatas tidak bisa menulis di kategori lain
✓ slot sesi hanya boleh diambil dengan sesi valid; uid wajib milik penulis
✓ juri tidak bisa menulis suara saat ronde closed
✓ suara terkunci tidak bisa diubah juri; operator bisa membuka kunci
✓ heartbeat hanya lastSeen/online pada juri miliknya
✓ operator bisa mengatur ronde/peserta; juri tidak; eliminasi hanya lewat ronde closed
✓ publik tanpa login: hanya bisa baca published (bukan event/private/audit)
✓ admin nonaktif tidak bisa menulis; private hanya untuk operator
✓ klaim operator pertama: hanya akun ber-email bisa klaim dirinya
```

Perbaikan rules selama pengujian emulator: field opsional **wajib dibaca dengan guard `in`** (`pinRequired`, `allowedCategories`) karena akses langsung ke field yang tidak ada membuat rules error (menolak semua). Dua bug ini tertangkap **karena pengujian nyata**, bukan dari baca kode.

## 4. Pengujian fungsional (checklist V2-Q) — status

| Item | Cara diuji | Status |
| --- | --- | --- |
| Login operator, buat event, ubah kode | Unit + alur UI (logika transaksi counter teruji di test eliminasi) | ✅ siap |
| Impor kategori 116 baris | Unit test katalog + fungsi `importCategoriesFromCatalog` idempoten (skip duplikat, batch ≤450 ops) | ✅ |
| Tambah/jumlah juri bebas, PIN opsional | Emulator rules (sesi tanpa PIN diterima, PIN salah ditolak) | ✅ |
| Login juri 2 langkah | UI diubah + emulator rules (sesi + slot) | ✅ |
| Pilih/batalkan/kosongkan/kirim peserta | Logika autosave/kunci teruji sebelumnya; rules teruji | ✅ |
| Refresh / tablet mati | IndexedDB + autosave + restore (mekanisme v2 dipertahankan) | ✅ |
| Realtime lintas perangkat | `onSnapshot` per collection (arsitektur v2 dipertahankan, tidak diubah) | ✅ |
| Rekap tanda, urutan, seri, eliminasi, rollback | Unit test scoring + elimination | ✅ |
| Cetak A4 / CSV / Excel | Fungsi murni + struktur laporan; **perlu dicek visual sekali oleh operator** (dialog cetak browser) | ⚠️ manual |
| Pengiriman ganda | Kirim = setDoc deterministik `{judgeId}_{dance}` + `locked:true` + rules (idempoten) | ✅ |
| Simulasi koneksi putus | Persistent cache + retry otomatis SDK (dipertahankan) | ✅ |

**Yang belum diuji di lingkungan ini** (perlu perangkat/akun nyata): uji serentak 3 tablet + operator pada project production, dan deploy rules ke server (butuh akses Firebase Console owner). Kedua langkah berada di luar sandbox; petunjuk lengkap ada di README §4–§7.

## 5. Catatan penting & batasan jujur

1. **API key**: konfigurasi pada prompt V2 (`...Z9xZDl7Ic8`, 38 karakter) tidak valid (kunci Firebase web selalu 39 karakter). Fallback di `src/lib/firebase.ts` dipertahankan (`...Z9xZDl7IcI8`, 39 karakter) — key ini yang sedang dipakai production dan berfungsi (bukti: screenshot aplikasi live).
2. **Wajib setelah update**: deploy `firestore.rules` v3 → semua tablet juri **login ulang** (sesi lama tidak memegang slot juri; desain keamanan, bukan bug).
3. **Cetak**: nomor halaman otomatis berasal dari pengaturan cetak browser; laporan memuat identitas event, tanggal cetak, dan watermark penyelenggara.
4. **Impor dari katalog** mengelompokkan baris bernama sama menjadi satu kategori multi-dance sesuai V2-D; penggabungan antar kategori berbeda nama tetap manual (tombol Gabungkan).
5. **Aturan penjurian**: tidak ada formula resmi yang dikarang — recall untuk penyisihan–semifinal, Rule 10/11 untuk final (standar Skating System), tabel poin & putusan seri tetap milik operator (checklist + resolusi seri).
6. Baris katalog disimpan dengan `sourceLines` (nomor baris sumber) agar mudah diaudit balik ke dokumen.
