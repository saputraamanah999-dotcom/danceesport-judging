# Dancesport E-Judging & Scrutineering (Next.js + Firebase Spark)

Aplikasi full-stack TypeScript untuk penilaian dansa olahraga:

- **Operator (admin/scrutineer)** — pengatur utama lomba: event, juri, kategori, peserta, ronde, eliminasi, hasil, audit.
- **Juri** — menilai lewat tablet/HP: kode lomba + nomor juri + PIN, autosave realtime, tahan refresh & offline.
- **Layar publik** `/live/{eventId}` — hanya baca, menampilkan hasil yang dipublikasikan operator.

Semua perangkat **realtime lewat `onSnapshot`** (tanpa polling, tanpa tombol sinkronkan, tanpa BroadcastChannel).
Berjalan penuh di **paket gratis Firebase Spark** — **tanpa Cloud Functions, tanpa Blaze**. Logika kritis
(login juri, eliminasi, finalisasi, rollback) dijalankan sebagai **transaksi Firestore dari klien** dan
dijaga **Firestore Rules**.

---

## 1. Prasyarat

- Node.js 18+ dan npm
- Akun Firebase dengan project **danceeco-650ec** (sudah ada)
- Firebase CLI untuk deploy rules: `npx firebase-tools login` (sekali)

## 2. Siapkan Firebase Console (sekali)

1. **Authentication → Sign-in method** → aktifkan:
   - **Email/Password** (untuk operator)
   - **Anonymous** (untuk tablet juri)
2. **Firestore Database** → buat database (mode produksi, lokasi terdekat).
3. **Project settings → Service accounts → Generate new private key** → simpan sebagai
   `serviceAccountKey.json` di root proyek ini (sudah masuk `.gitignore`).

## 3. Isi file environment

`.env.local` sudah terisi config Firebase proyek ini:

```
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=danceeco-650ec.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=danceeco-650ec
...
```

`.env.setup` berisi kredensial operator pertama (jangan di-commit):

```
ADMIN_EMAIL=gdeyudi86@gmail.com
ADMIN_PASSWORD=yudi123
```

Password **tidak** disimpan di Firestore atau kode — hanya di Firebase Auth (ter-hash).

## 4. Jalankan

```bash
npm install
npm run setup             # OPSIONAL (hanya PC): buat akun operator + collection awal + cek rules
npm run deploy:firebase   # deploy firestore.rules + firestore.indexes.json (alternatif: panel "Pasang Rules" di /operator)
npm run dev               # http://localhost:3000
```

**Login operator sekarang otomatis (tanpa npm run setup):** begitu login pertama berhasil,
aplikasi langsung membuat dokumen `admins/{uid}` (klaim diri sendiri, dijaga rules — hanya akun
ber-email yang bisa, juri anonim tidak). Bila Firestore Rules belum terpasang di server, halaman
login menampilkan **panel "Pasang Rules"**: tombol **Salin Rules** → tempel di Firebase Console →
Firestore Database → Rules → **Publish** → tap **Coba Lagi**. Semuanya bisa dari HP.

`npm run setup` (jika dijalankan dari PC) tetap melakukan:
1. membuat/memperbarui akun operator dari `.env.setup`,
2. menulis `admins/{uid}` lebih awal,
3. membuat `events/__bootstrap` (dokumen teknis agar collection langsung ada; diabaikan aplikasi),
4. memeriksa provider Email/Password & Anonymous (memberi petunjuk bila belum aktif),
5. memeriksa apakah rules ter-deploy sama dengan `firestore.rules` lokal.

**Tidak ada seeding** kategori/peserta/juri — semuanya dibuat operator di aplikasi, dan script
**tidak mengubah data produksi yang sudah ada**.

## 5. Alur kerja operator

1. **Login** `/operator` dengan email & password dari `.env.setup`.
2. **+ Event** → nama + kode lomba unik (dipakai juri untuk login).
3. Tab **Juri** → tambah juri (nomor otomatis, PIN 4–6 angka). Konfirmasi sesi juri baru bila perlu.
4. Tab **Kategori** → buat kategori, pilih dansa (C, R, S, J, PD, W, T, SF, QS, VW — maks 5).
   Nomor urut otomatis sesuai waktu dibuat; bisa digeser ↑/↓. Nama kembar ditawari **gabung** atau **pisah**.
5. Tab **Peserta** → tambah manual atau **Impor Massal** (tempel Excel/CSV: `no dada,nama`).
   No. dada unik per kategori. Hapus ditolak otomatis bila kategori sudah punya suara.
6. Tab **Ronde & Eliminasi** → aktifkan kategori → buat ronde (kuota otomatis; Final otomatis 6 besar)
   → **Buka** (semua tablet ikut pindah otomatis) → pantau tab **Monitor** → **Tutup** → jalankan **Gerbang Eliminasi**.
7. Tab **Hasil & Rekap** → Export CSV / Cetak / **Publikasi** ke layar publik. Edit skor wajib alasan (audit).
8. Tab **Audit** → jejak semua perubahan penting (siapa, kapan, sebelum/sesudah).
9. Tab **Pengaturan** → ganti password, tambah operator, tabel poin final, salin tautan `/live`.

### Gerbang eliminasi (3 lapis)

1. UI menonaktifkan tombol;
2. transaksi Firestore **membaca ulang semua suara di dalam transaksi** dan menolak bila:
   ronde belum `closed`, ada juri aktif yang belum mengirim (semua dansa), suara masih 0,
   ada peserta tanpa nilai lengkap, atau seri di garis kuota belum diputuskan;
3. Firestore Rules menolak perubahan status peserta ke `eliminated` bila ronde yang dirujuk bukan `closed`.

Checklist pra-eliminasi (centang hijau/merah), layar putus-seri (loloskan semua / gugurkan semua /
pilih manual), konfirmasi "Saya sudah memeriksa hasilnya", dan **rollback** dengan audit sudah tersedia.
Peserta gugur **tidak pernah dihapus** — hanya status `eliminated` + `eliminatedInRoundId`.

## 6. Tablet juri

- Masuk `/juri`: **kode lomba + nomor juri + PIN** (Firebase Anonymous Auth).
- Pilihan tersimpan otomatis per ketukan (debounce ±300 ms) ke `drafts/{judgeId}_{dance}`
  dan dicadangkan di **IndexedDB**.
- Refresh / tablet mati / koneksi putus → **pilihan pulih otomatis**
  ("Dipulihkan: N peserta"). Snapshot dari perangkat lain tidak menimpa edit lokal yang belum tersimpan.
- Indikator: `Tersimpan` · `Menyimpan...` · `Gagal menyimpan (dicoba ulang otomatis)`; chip koneksi di header menampilkan
  `fromCache`/`hasPendingWrites`.
- **Kirim** mengunci suara (`locked: true`). Multi-dansa: nilai per dansa; tetap bisa mundur selama belum dikunci.
- Batas pilihan = kuota ronde. Final: setiap peserta satu rank unik (Rule 10/11 dihitung sistem).
- Toggle tampil/sembunyi nama, **Wake Lock** (layar tidak tidur), mode **layar penuh**.
- Perpindahan kategori/ronde/dansa oleh operator otomatis mengikuti ke semua tablet.

## 7. Hasil & kategori kembar nama

- Kategori dengan nama sama (setelah normalisasi) punya `groupKey` sama → tampil sebagai **satu hasil**;
  poin final dijumlahkan per nomor dada lintas kategori kembar. Gabung/urai manual (tercatat di audit).
- Poin final default: tempat 1–6 = 7,5,4,3,2,1 (dapat diubah di Pengaturan).
- Penyisihan–Semi Final: **total tanda recall**. Final satu dansa: **Skating System Rule 10**;
  multi-dansa: **Rule 11** (total tempat + pemutus seri mayoritas tempat agregat, lengkap dengan dead heat).

## 8. Proteksi anti-salin (semua halaman)

- CSS global `user-select:none`, `-webkit-touch-callout:none`; teks tidak bisa diblok; klik kanan / tekan lama
  tidak memunculkan menu Salin/Bagikan/Cari; gambar tidak bisa diseret.
- Hook `useAntiCopy`: blokir `contextmenu/copy/cut/selectstart/dragstart`; di desktop juga Ctrl/Cmd + C, X, A, U, S, P
  di luar kolom ketik.
- Pengecualian wajib: `input`, `textarea`, `contenteditable` tetap bisa mengetik & menempel (impor massal).
- `<meta name="format-detection" content="telephone=no, address=no, email=no">` — nomor dada tidak jadi link telepon.
- Tombol milik aplikasi (Export CSV, Cetak, Salin Tautan) tetap berfungsi.
- **Catatan jujur:** ini pencegahan di sisi tampilan. Screenshot dan DevTools tidak bisa dicegah.

## 9. Model data (granular)

```
events/{eventId}
  name, code, status, activeCategoryId, activeRoundId, pointsTable, createdAt
events/{eventId}/counters/main              nextCategoryOrder, nextParticipantOrder (dipakai di transaksi)
events/{eventId}/judges/{judgeId}           name, order, active, lastSeen, online
events/{eventId}/private/judgePins          map judgeId -> PIN  (hanya operator)
events/{eventId}/judgeSessions/{uid}        judgeId, pin, confirmed, lastSeen  (sesi juri per perangkat)
events/{eventId}/categories/{catId}         name, normalizedName, groupKey, order, dances[]
  .../participants/{bib}                    bib, name, order, status, eliminatedInRoundId
  .../rounds/{roundId}                      type, index, quota, status, advancedBibs, eliminatedBibs, version
    .../drafts/{judgeId}_{dance}            recall[], ranking{}, updatedAt   (autosave)
    .../votes/{judgeId}_{dance}             recall[], ranking{}, submittedAt, locked
events/{eventId}/auditLogs/{logId}          actor, action, detail, before, after, createdAt
events/{eventId}/published/{docId}          hasil yang dipublikasikan (dibaca publik)
admins/{uid}                                email, role:"operator", active
```

Semua tulisan kecil & spesifik (`setDoc/updateDoc/writeBatch/runTransaction`), pakai `serverTimestamp()`,
tidak pernah menimpa seluruh state. Ronde punya field `version` untuk mencegah dua operator saling menimpa.

### Keamanan rules (ringkas)

- Operator: akses penuh hanya jika uid ada di `admins/{uid}` dan `active == true`.
- Juri: baca event/kategori/peserta/ronde; tulis **hanya** `drafts` & `votes` miliknya
  (`judgeId` divalidasi terhadap `judgeSessions/{uid}`), **hanya saat ronde `open`**;
  suara yang `locked` tidak bisa diubah juri (operator bisa membuka kunci).
- Login juri: PIN diverifikasi **oleh rules** terhadap `private/judgePins` (juri tidak pernah bisa membaca PIN siapa pun).
- Publik: hanya `events/{eid}/published` yang boleh dibaca tanpa login.
- Tidak ada `allow read, write: if true` untuk data lomba di mana pun.

## 10. Hemat kuota Spark (50 rb baca / 20 rb tulis per hari)

- **Satu listener per collection** pada satu waktu (operator ±9 listener, tablet juri ±6).
- Draft juri di-debounce 300 ms; tanpa polling; tanpa sinkron ulang berkala.
- Heartbeat juri setiap 90 detik **hanya saat layar terlihat** → ±1.900 tulis/juri/hari penuh; jauh di bawah batas.
- Rules evaluation tidak dihitung sebagai baca dokumen.
- Pemakaian realistis 1 hari kejuaraan (6 juri, 100 peserta, 8 kategori): ribuan baca, ratusan–ribuan tulis → **aman**.

## 11. Pengujian

```bash
npm test          # unit test penilaian & gerbang eliminasi (Vitest)
npm run test:rules  # tes Rules di Firebase Emulator (butuh emulator: npx firebase-tools emulators:start)
```

Unit test mencakup: recall multi-dansa, seri garis kuota, Rule 10 (kaskade + dead heat),
Rule 11 (total, pemutus mayoritas, seri dipertahankan), gerbang eliminasi (ronde belum closed,
juri belum kirim, peserta belum lengkap, seri belum diputuskan, peserta gugur tidak dihapus).
Tes Rules mencakup: PIN salah ditolak, juri tidak bisa menulis suara juri lain, tidak bisa menulis
saat ronde tutup, suara locked tidak bisa diubah juri, publik hanya bisa baca `published`.

## 12. Kriteria lulus (sesuai spesifikasi)

- ✅ Dua HP berbeda melihat perubahan operator secara langsung (semua layar `onSnapshot`).
- ✅ Juri refresh di tengah memilih → pilihan kembali utuh (IndexedDB + persistent cache + banner "Dipulihkan").
- ✅ Eliminasi ditolak saat nilai masih 0 atau juri belum lengkap (checklist + transaksi + rules).
- ✅ Peserta gugur tidak hilang dari database (status `eliminated`, bukan delete; rollback tersedia).
- ✅ Kategori kembar nama tampil sebagai satu hasil dengan satu poin (groupKey + penggabungan poin).
- ✅ Kategori & peserta baru tampil sesuai urutan pembuatan (counters + transaksi).
- ✅ Admin masuk dengan gdeyudi86@gmail.com / yudi123 dan **otomatis terdaftar** di collection `admins` pada login pertama (klaim diri, tanpa `npm run setup`).
- ✅ Tekan lama / klik kanan tidak memunculkan menu salin di HP maupun desktop (CSS + hook, pengecualian kolom ketik).
- ✅ Seluruh aplikasi berjalan di paket Spark tanpa Cloud Functions.

## 13. PWA

Manifest + service worker sederhana disertakan (shell offline, cache aset statis).
Install di tablet: buka `/juri` di Chrome → "Tambahkan ke layar utama".

## 14. Yang dibuang dari versi lama

Seed 115 kategori, `seedAll17SessionsToFirestore`, `syncAllNow`, `BroadcastChannel`, mirror localStorage
sebagai sumber data, `_SESSION_REGISTRY`, `deletedCatIds`, password admin hardcoded, `runJudgeSimulation`
dan satu file HTML raksasa — semuanya tidak ada di versi ini. Fitur lama yang berfungsi tetap ada:
empat ronde, kuota, multi-dansa maks 5, toggle nama, edit skor admin (dengan alasan), export CSV, audit log.

## 15. Struktur proyek

```
├── firestore.rules            # rules ketat (operator/juri/publik)
├── firestore.indexes.json
├── firebase.json
├── scripts/setup.ts           # npm run setup
├── src/
│   ├── app/                   # / (lobby), /operator, /juri, /live/[eventId]
│   ├── components/operator/   # dashboard + 9 tab
│   ├── components/judge/      # tablet juri
│   ├── hooks/                 # useAntiCopy, useWakeLock/useFullscreen
│   └── lib/                   # firebase, types, scoring, elimination, actions, eventContext, syncStatus
├── tests/                     # vitest (scoring, elimination) + tes rules emulator
└── public/                    # manifest, sw.js, icons
```

## 16. Deploy ke Vercel (SUDAH AKTIF)

- **Repo GitHub**: `saputraamanah999-dotcom/danceesport-judging` (branch `main`) — setiap push otomatis di-build & deploy Vercel.
- **URL produksi**: `https://danceesport-judging.vercel.app`
- **Env**: config web Firebase bersifat publik & dilindungi rules; nilai fallback sudah tertanam di `src/lib/firebase.ts` sehingga build tidak pernah gagal walau tanpa Environment Variables. File `.env.production` **tidak lagi di-commit** (sesuai permintaan) — untuk override, isi Environment Variables di Vercel → Project → Settings. Contoh struktur variabel ada di dokumentasi, tidak perlu file .env di repo.

**Dua langkah WAJIB di dashboard (sekali):**

1. **Matikan Deployment Protection (SSO)** — tanpa ini pengunjung dialihkan ke login Vercel dan tablet juri tidak bisa masuk:
   - Vercel → Project `danceesport-judging` → **Settings → Deployment Protection** → matikan **SSO Protection** (juga Standard Protection bila ada).
2. **Daftarkan domain ke Firebase Auth**:
   - Firebase Console → Authentication → Settings → **Authorized domains** → Add domain → `danceesport-judging.vercel.app`.

> Catatan: di akun Vercel ini ada 3 proyek kembar (`danceesport-judging`, `danceesport-judgingg`, `danceesportt-judgingg`) yang semuanya terhubung ke repo yang sama. Cukup pertahankan **`danceesport-judging`**; hapus dua lainnya (Settings → General → Delete Project) agar build minutes tidak terbuang.

## 17. Troubleshooting

| Gejala | Solusi |
| --- | --- |
| Buka URL Vercel → 404 / minta login Vercel | Deployment Protection (SSO) masih aktif — matikan di Settings → Deployment Protection (lihat bagian 16) |
| `permission-denied` saat login operator / "mental" kembali ke login | Halaman login sekarang menampilkan panel **"Pasang Rules"**: Salin Rules → Firebase Console → Firestore → Rules → Publish → Coba Lagi. Sekali ini saja. |
| Juri tidak bisa masuk | PIN salah / juri nonaktif / rules belum di-deploy |
| Data tidak muncul realtime | Cek chip koneksi; pastikan Internet; Firestore persistent cache akan menyambung ulang sendiri |
| `npm run test:rules` gagal | Jalankan emulator dulu: `npx firebase-tools emulators:start --only firestore` |

---

## 18. Perbaikan 18 Desember 2026

- **Bug login operator (bounce/"mental") diperbaiki**: penyebabnya bukan password — dokumen `admins/{uid}`
  belum ada dan rules lama menolak membuatnya, sehingga aplikasi langsung signOut diam-diam. Sekarang:
  login pertama **otomatis mendaftarkan operator** (klaim diri dijaga rules; juri anonim tidak bisa klaim),
  dan bila rules belum terpasang, tampil **panel perbaikan sekali-klik** (Salin Rules → Publish → Coba Lagi)
  lengkap dengan pesan error berbahasa manusia — tidak ada lagi pentalan tanpa penjelasan.
- Teks footer login *"Akun operator dibuat oleh npm run setup"* dihapus.
- `firestore.rules`: aturan klaim operator pertama (+ tes rules di emulator & tes parity snippet).
- `.env.production` dikeluarkan dari repo (gitignore); config web Firebase memakai fallback publik
  di `src/lib/firebase.ts` — build Vercel aman tanpa Environment Variables.
- Pesan error login diperjelas (provider belum aktif, domain belum terdaftar, koneksi, dsb.),
  versi aplikasi naik ke **v2.1.0** (terlihat di tab Debug & Perbaikan).

---

Dibangun ulang dari nol sebagai pengganti satu file HTML — arsitektur granular, aman kuota, dan siap dipasang di tablet juri.
