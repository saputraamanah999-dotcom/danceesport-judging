# PANDUAN OPERATOR & JURI — Dancesport E-Judging & Scrutineering v3

Identitas: **I Gede Yudi Septian Permana, S.Or., M.Pd** · Cloud Firestore Real-Time — **danceeco-650ec**

---

## A. Setup Firebase (sekali, ±10 menit)

1. Buka <https://console.firebase.google.com> → project **danceeco-650ec**.
2. **Build → Authentication → Sign-in method**: aktifkan **Email/Password** dan **Anonymous**.
3. **Build → Firestore Database**: buat database (produksi). Kalau sudah ada, lewati.
4. **Authentication → Settings → Authorized domains**: tambahkan `danceesport-judging.vercel.app` (dan domain lain yang dipakai).
5. Pasang **Rules v3** — dua cara:
   - **Dari HP (paling cepat):** buka `/operator` → login → bila muncul panel "Pasang Rules": tap **Salin Rules** → Firebase Console → Firestore → **Rules** → hapus isinya → tempel → **Publish** → kembali → **Coba Lagi**.
   - **Dari komputer:** `npm install` lalu `npm run deploy:firebase`.
6. (Opsional) Seed katalog: `node seed-firebase.js` (lihat README §5). **Tanpa ini pun aplikasi tetap lengkap** — impor kategori bisa langsung dari dashboard.

## B. Membuat akun operator

- Akun Email/Password **pertama** yang login di `/operator` otomatis terdaftar sebagai operator (klaim diri, dijaga rules).
- Operator tambahan: login sebagai operator → tab **Pengaturan** → **Tambah Operator** (email + password min 6 karakter).
- Ganti password: tab **Pengaturan** → **Ganti Password Operator Ini** (isi password lama).

## C. Menyiapkan lomba (urutan kerja)

1. **+ Event** (header) → nama + **kode lomba** (juri akan memakai kode ini; contoh `DANCECO026`).
2. Tab **Sesi** → isi tanggal/lokasi/deskripsi → atur **status event** (Draft → Persiapan → Berlangsung → Selesai → Dipublikasikan) → tentukan **mode PIN**:
   - **Tanpa PIN** (default): juri cukup kode + nomor juri.
   - **Aktifkan PIN**: juri wajib PIN — pastikan PIN tiap juri diisi di tab Juri.
3. Tab **Juri** → tambah juri satu-satu ATAU **Buat cepat N juri** (mis. 6 → otomatis "Juri 1"–"Juri 6"). Untuk setiap juri: **Nama** (ubah), **PIN** (bila mode PIN), **Tugas** (pilih kategori yang boleh dinilai; kosong = semua), **Aktif/Nonaktif**.
4. Tab **Kategori** → **Impor dari Katalog** → (opsional: cari & centang sebagian) → **Impor Semua**. Hasil: 38 kategori resmi (116 baris dokumen) langsung tersedia, lengkap dengan dance-nya. Nama bisa diperbaiki lewat tombol **Nama** — ejaan asli dokumen dipertahankan saat impor.
   - **Mengubah urutan**: *pencet lama* kartu kategori (~setengah detik) lalu **geser** ke posisi tujuan (bekerja dengan jari di HP/tablet); garis biru menunjukkan tempat jatuh, urutan tersimpan otomatis. Alternatif: tombol **↑ ↓** atau **⇅ Posisi** (ketik nomor posisi, mis. 40 → 1).
5. Tab **Kategori → Master Dance** (kelola) → aktif/nonaktifkan dance, ganti nama, urutkan, tambah dance baru.
6. Tab **Peserta** → pilih kategori → **Tambah** (tap "Oto" untuk nomor otomatis) atau **Impor Massal** (tempel `no dada,nama` dari Excel). Cari/filter/hapus massal lewat checkbox; **Riwayat** menampilkan rekap penilaian peserta per ronde. Daftar peserta selalu mengikuti kategori yang dipilih di dropdown.
   - **Terapkan peserta antar kategori sejenis (V3.2)**: bila ada kategori LAIN dengan nama sama tapi dance berbeda (mis. "Hallo" dance C dan "Hallo" dance R), di tab Peserta muncul tombol **⇄ Terapkan dari dance …** — satu klik menyalin seluruh peserta kategori itu ke kategori ini (idempoten: no. dada/nama yang sudah ada dilewati). Dance & ronde tiap kategori tetap dikelola terpisah.
   - **Pemulihan Peserta (V3.3)**: peserta yang dihapus tidak hilang selamanya — masuk panel **♻ Pemulihan Peserta** di tab Peserta dan bisa dipulihkan satu klik. Peserta yang **gugur** (termasuk hasil gugur otomatis) juga bisa diaktifkan kembali lewat panel yang sama atau tombol **Pulihkan** pada baris peserta.
7. Tab **Ronde & Eliminasi** → pilih kategori aktif → **Buat Ronde** (Penyisihan → Perempat Final → Semi Final → Final; kuota otomatis, bisa diubah **Kuota**).
8. **Otomatisasi Ronde (V3.3)** — kartu di atas tab Ronde & Eliminasi, dua saklar besar:
   - **Gugur Otomatis**: saat ronde ditutup & semua suara lengkap, peserta di bawah kuota (termasuk yang tidak dapat tanda/nilai sama sekali) langsung ditandai GUGUR — tanpa klik Eksekusi Eliminasi.
   - **Lanjutkan Otomatis**: begitu semua juri selesai mengirim, ronde otomatis ditutup, diolah, ronde berikutnya dibuat & **GO-LIVE sendiri** — semua tablet juri langsung pindah ke Perempat Final/Semi Final dst. tanpa refresh.
   - **Resolusi seri otomatis**: bila ada seri di garis kuota saat mode otomatis — pilih "Loloskan semua yang seri" (aman) atau "Gugurkan semua yang seri".
   - Otomatisasi berjalan di perangkat operator selama halaman `/operator` terbuka; bila gagal (mis. data janggal) sistem berhenti dan memberi pesan — proses manual tetap tersedia.

## D. Saat perlombaan berjalan

1. **GO-LIVE 1 klik (V3.1)**: tombol **Aktifkan** pada kartu kategori (tab Kategori) atau **Buka & Aktifkan** pada ronde (tab Ronde & Eliminasi) sekaligus: menetapkan kategori/ronde aktif, **membuka ronde**, dan **mengonfirmasi SEMUA sesi juri** yang menunggu — dalam satu tulisan batch. Semua tablet juri berubah **< 1 detik** lewat listener real-time, **tanpa refresh** dan tanpa konfirmasi per perangkat.
2. Juri yang login **saat ronde sudah terbuka** juga langsung terkonfirmasi otomatis (tidak perlu dikonfirmasi ulang di tab Juri). Konfirmasi manual per perangkat tetap tersedia di tab Juri bila diperlukan.
3. Pantau tab **Monitor** (matriks juri × peserta realtime) atau chip status di **Ronde & Eliminasi** (Menunggu juri / Sebagian / Semua juri / Terkunci).
4. Setelah selesai → **Tutup** ronde → **Gerbang Eliminasi**:
   - checklist hijau/merah menunjukkan syarat yang belum terpenuhi;
   - bila seri di garis kuota: pilih **Loloskan semua / Gugurkan semua / Pilih manual**;
   - centang "Saya sudah memeriksa hasilnya" → **Eksekusi** (atau **Finalisasi** untuk Final).
   - Lolos otomatis masuk ronde berikutnya; **Rollback** tersedia selama ronde berikutnya masih kosong.
   - Dengan **Gugur Otomatis/Lanjutkan Otomatis aktif (V3.3)**, langkah ini berjalan sendiri — Monitor menampilkan progres "menunggu suara x/y" lalu pesan otomatisnya.
5. Salah buka ronde / perlu penjurian ulang? → **Reset** (menghapus draft+suara ronde itu saja).
6. Tab **Hasil & Rekap** → pilih kategori + ronde:
   - Ronde recall: urutan berdasarkan **total tanda** (jangan disamakan dengan ranking final).
   - Final: **Skating System Rule 10** (satu dance) / **Rule 11** (multi-dance), termasuk dead-heat.
   - **Cetak Hasil (A4/PDF)** / **Cetak Rekap Juri** / **Cetak Daftar Peserta** / **Export CSV** / **Export Excel**.
   - **Publikasi** → hasil tampil di layar publik; **Batalkan Publikasi** kapan saja.

## E. Login juri (tablet/HP)

1. Buka halaman **Juri** (`/juri`) — bisa di-install ke layar utama ("Tambahkan ke layar utama").
2. Isi **KODE LOMBA** (dari operator) → **Cari**.
3. **Pilih nomor juri** (tombol besar; nomor nonaktif tampak coret).
4. Bila event memakai PIN → isi PIN → **MASUK**.
5. Pilih **dance** (tab atas, mis. C/R/S/J/PD), ketuk kartu peserta yang lolos (Final: ketuk berurutan untuk nomori 1,2,3,…), cek angka `x/kuota dipilih` → **Kirim** → terkirim & terkunci.
   - **Setiap dance mulai dari kosong (V3.2)** — pilihan dance sebelumnya TIDAK terbawa. Dance yang sudah terkirim (✓) bila dibuka lagi hanya menampilkan nilai terkirimnya (terkunci).
6. **Kosongkan** bila salah semua. Refresh/tablet mati → pilihan pulih otomatis.
7. Bila nomor juri diambil alih perangkat lain → tablet ini terkunci otomatis (pemberitahuan merah). Bukan error — lapor operator bila keliru.

## F. Layar publik

- Bagikan tautan `https://…/live/{eventId}` (tombol **Salin Tautan /live** di tab Hasil, atau tab Pengaturan).
- Hanya hasil yang **sudah dipublikasikan** yang tampil — nilai internal tidak pernah bocor.

## G. Masalah umum

| Gejala | Penanganan |
| --- | --- |
| Login operator muncul panel "Pasang Rules" | Salin Rules → Publish di Console → Coba Lagi (sekali saja). |
| GO-LIVE/otomatisasi macet "insufficient permissions" | Rules lama masih terpasang di Console — salin ulang **Rules v3.3** (tombol Salin Rules) lalu Publish. |
| Juri tidak bisa kirim (bisa pilih) | Rules v3 belum ter-deploy ATAU sesi lama → login ulang tablet. |
| Juri tidak bisa masuk | Cek juri **aktif**, PIN (bila mode PIN), provider **Anonymous** aktif. |
| Tablet terkunci "sesi diambil alih" | Memang begitu bila ada perangkat lain login nomor sama. Cabut sesi lama di tab Juri bila perlu. |
| Popup cetak tidak muncul | Izinkan popup di browser; laporan terbuka di tab baru lalu cetak. |
| Data tidak realtime | Cek chip koneksi (offline / menyambung ulang); pastikan internet. |
| Nomor urut kacau | Tab Debug → **Perbaiki Counter Urutan**. |
