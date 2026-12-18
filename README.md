# Dancesport E-Judging & Scrutineering (Next.js + Firebase Spark) — v3.0.0

Aplikasi full-stack TypeScript untuk penilaian dansa olahraga (E-Judging & Scrutineering):

- **Operator (admin/scrutineer)** — pengatur utama lomba: event, juri, kategori, peserta, ronde, eliminasi, hasil, cetak/ekspor, publikasi, audit.
- **Juri** — menilai lewat tablet/HP: **kode lomba → pilih nomor juri → (PIN bila diaktifkan) → MASUK**, autosave realtime, tahan refresh & offline.
- **Layar publik** `/live/{eventId}` — hanya baca, menampilkan hasil yang dipublikasikan operator.

Semua perangkat **realtime lewat `onSnapshot`** (tanpa polling, tanpa tombol sinkronkan).
Berjalan penuh di **paket gratis Firebase Spark** — **tanpa Cloud Functions, tanpa Blaze**.
Project Firebase: **danceeco-650ec**. Panduan singkat: lihat [`PANDUAN.md`](./PANDUAN.md);
laporan audit & pengujian: [`LAPORAN-AUDIT-PENGUJIAN.md`](./LAPORAN-AUDIT-PENGUJIAN.md).

---

## 1. Yang baru di v3.0.0 (Master Prompt V2)

| Bagian V2 | Implementasi |
| --- | --- |
| B.2 Login juri 2 langkah | `/juri`: masukkan **KODE LOMBA** → tombol nomor juri (dibuat operator) → **MASUK**. PIN hanya diminta bila operator mengaktifkan mode PIN. |
| B.2 PIN opsional | Toggle **Aktifkan/Matikan PIN** di tab Sesi (`events/{eid}.pinRequired`). Rules memvalidasi PIN server-side hanya saat mode aktif. |
| B.2 Jumlah juri bebas | Tambah satu per satu atau **Buat cepat N juri** (Juri 1..N, PIN bersama opsional). Nama/nomor bebas diubah. |
| B.2 Kategori tugas juri | Tab Juri → **Tugas**: pilih kategori yang boleh dinilai (kosong = semua). Divalidasi **rules**, bukan cuma UI. |
| B.2 Ambil alih sesi aman | `judgeSlots/{judgeId}`: perangkat baru menimpa slot; perangkat lama otomatis kehilangan hak tulis + ditandai di layar. Mengirim nilai dengan identitas juri lain **ditolak rules** (anti-spoofing). |
| C Data event | Tanggal, lokasi, deskripsi, kode lomba, dan **5 status event**: Draft / Persiapan / Berlangsung / Selesai / Dipublikasikan. |
| D Kategori dari dokumen | **116 baris** dokumen "nama kategori.doc" tertanam sebagai katalog + `seed-firebase.js`. Tombol **Impor dari Katalog** (pilih semua/sebagian, idempoten). Ejaan asli dipertahankan (`Syncronize`, `Solo Resing Star`); nama bisa diedit setelah impor. |
| D Relasi kategori-dance | Baris bernama sama dikelompokkan jadi satu kategori multi-dance (mis. Solo Amateur = 10 dance). Gabung/urai/urut/aktif-nonaktif/edit nama tersedia. |
| E Master dance | Tab Kategori → **Master Dance**: aktif/nonaktif, ganti nama, urutan, tambah dance baru, hapus (terproteksi bila masih dipakai). |
| F Peserta | Nomor dada **otomatis/manual**, impor massal, pencarian, filter status, riwayat penilaian per peserta, hapus massal (checkbox). |
| G Penilaian & rekap | Kartu peserta tap-to-recall, kuota ronde, konfirmasi kirim, kunci anti-dobel, pemulihan refresh, rekap tanda per juri, status juri (Menunggu / Sebagian / Semua / Terkunci). |
| H Ronde & eliminasi | Ronde bebas, kuota, buka/tutup, gerbang eliminasi 3 lapis + tie-break (loloskan semua/gugurkan/pilih manual), **Reset Ronde**, rollback, ronde berikutnya otomatis. |
| I Multi-dance | Penilaian terpisah per dance; hasil final gabungan **Rule 10/11 (Skating System)**; kategori kembar nama digabung via groupKey. |
| K Tombol status | Semua tombol mutasi punya **loading state**, toast gagal bila Firestore menolak, dan status diambil dari listener Firestore (bukan teks lokal). |
| L Penghapusan | Checkbox pilih satu/banyak/semua (kategori & peserta), hapus massal berkonfirmasi, kategori bersuara **ditolak otomatis** (riwayat aman), Reset terpisah per ronde. |
| M Cetak & ekspor | **Cetak Hasil (A4/PDF)**, **Cetak Rekap Juri**, **Cetak Daftar Peserta**, **Export CSV**, **Export Excel (.xls)**, Publikasi + **Batalkan Publikasi**. Laporan memuat identitas event, tanggal cetak, watermark penyelenggara. |
| O Seed & rules | `seed-firebase.js` (preview/apply, idempoten, laporan jumlah) + `firestore.rules` v3 (PIN opsional, slot, tugas juri, master dance, katalog, publik read-only). |

Fitur lama yang tetap dipertahankan: transaksi eliminasi 3 lapis, rollback, audit log, edit skor dengan alasan, tab Debug & probe rules, PWA, anti-salin, wake lock, layar penuh, status sinkronisasi realtime.

---

## 2. Prasyarat

- Node.js 18+ dan npm
- Akun Firebase project **danceeco-650ec** (sudah ada)

## 3. Siapkan Firebase Console (sekali)

1. **Authentication → Sign-in method** → aktifkan **Email/Password** (operator) dan **Anonymous** (tablet juri).
2. **Firestore Database** → buat database (mode produksi, lokasi terdekat).
3. **Authentication → Settings → Authorized domains** → tambahkan domain aplikasi (mis. `danceesport-judging.vercel.app`).

## 4. Jalankan

```bash
npm install
npm run dev                    # http://localhost:3000
```

**Login operator otomatis:** akun Email/Password pertama yang login di `/operator` langsung
terdaftar di collection `admins` (klaim diri, dijaga rules). Bila rules server masih versi lama,
halaman login menampilkan panel **"Pasang Rules"**: **Salin Rules** → Firebase Console →
Firestore → Rules → **Publish** → **Coba Lagi**. Semua bisa dari HP.

Deploy rules dari komputer:

```bash
npm run deploy:firebase        # firestore.rules + firestore.indexes.json
```

> **PENTING setelah update ke v3:** deploy rules v3, lalu semua tablet juri **login ulang**
> (sesi lama tidak memegang slot juri sehingga tidak bisa mengirim nilai — ini mekanisme
> keamanan baru, bukan bug).

## 5. Seed katalog kategori (opsional, disarankan)

```bash
node seed-firebase.js                      # PREVIEW: laporan tanpa menulis
node seed-firebase.js --apply              # tulis katalog 116 baris + master dance ke Firestore
node seed-firebase.js --apply --force      # tulis ulang katalog
node seed-firebase.js --apply --with-demo-event=DANCECO026 --judges=6 --pin=1234
```

Butuh `serviceAccountKey.json` (Firebase Console → Project settings → Service accounts).
Seed **tidak berjalan otomatis** dari website dan **tidak menimpa** data yang sudah ada.

**Alternatif tanpa komputer:** login operator → tab **Kategori** → **Impor dari Katalog**
→ impor semua (38 kelompok / 116 baris). Hasilnya sama.

## 6. Alur kerja operator

1. **+ Event** → nama + kode lomba (dipakai juri). Lengkapi tanggal/lokasi di tab **Sesi**; atur **mode PIN** di sini juga.
2. Tab **Juri** → tambah juri (atau Buat cepat N juri). Atur **Tugas** (kategori yang boleh dinilai) bila perlu.
3. Tab **Kategori** → **Impor dari Katalog** (semua kategori resmi masuk sekali klik). Kelola **Master Dance** di bagian bawah tab yang sama.
4. Tab **Peserta** → pilih kategori → tambah (nomor otomatis) atau **Impor Massal** (`no dada,nama`).
5. Tab **Ronde & Eliminasi** → kategori aktif → **Buat Ronde** (kuota otomatis; Final 6 besar) → **Buka** → pantau **Monitor** → **Tutup** → **Gerbang Eliminasi** (checklist + putus seri + konfirmasi). Lolos otomatis masuk ronde berikutnya.
6. Tab **Hasil & Rekap** → pilih kategori+ronde → hasil (recall / Rule 10/11) → **Cetak Hasil (A4/PDF)** / **Export CSV / Excel** → **Publikasi** (bisa dibatalkan).
7. Tab **Audit** → jejak semua perubahan penting. Tab **Pengaturan** → ganti password, tambah operator, tabel poin, tautan `/live`. Tab **Debug** → diagnostik & perbaikan.

### Gerbang eliminasi (3 lapis)

1. UI menonaktifkan tombol;
2. transaksi Firestore membaca ulang semua suara di dalam transaksi dan menolak bila: ronde belum `closed`, ada juri aktif belum mengirim (semua dance), suara 0, peserta tanpa nilai lengkap (final), atau seri di garis kuota belum diputuskan;
3. rules menolak perubahan status peserta ke `eliminated` bila ronde yang dirujuk bukan `closed`.

Peserta gugur **tidak pernah dihapus** — hanya `status: eliminated` + `eliminatedInRoundId` (rollback tersedia).

## 7. Tablet juri

1. Buka `/juri` → masukkan **KODE LOMBA** → **Cari**.
2. Pilih nomor juri dari tombol yang tampil (nomor nonaktif tampil coret).
3. Bila mode PIN aktif → isi PIN → **MASUK**.
4. Pilih dance (tab di header, multi-dance), ketuk kartu peserta untuk recall (atau nomori pada Final), **Kirim** → terkunci.
5. Refresh/tablet mati → pilihan pulih otomatis (IndexedDB + autosave draft).
6. Bila nomor juri diambil alih perangkat lain, tablet ini otomatis terkunci dengan pemberitahuan.

## 8. Model data

```
catalog/categories                      katalog resmi 116 baris + 38 kelompok (seed)
catalog/dances                          master dance (seed)
events/{eventId}
  name, code, status(draft|persiapan|berlangsung|selesai|publikasi),
  activeCategoryId, activeRoundId, pointsTable, date, location, description, pinRequired
  dances/{code}                          code, name, active, order (master dance per event)
  judges/{judgeId}                       name, order, active, allowedCategories[], lastSeen, online
  private/judgePins                      map judgeId -> PIN (hanya operator)
  judgeSessions/{uid}                    judgeId, pin?, confirmed, lastSeen (sesi per perangkat)
  judgeSlots/{judgeId}                   uid, at — slot sesi aktif (anti-spoofing & takeover)
  categories/{catId}                     name, normalizedName, groupKey, order, dances[], active, sourceLines[]
    participants/{bib}                   bib, name, order, status, eliminatedInRoundId
    rounds/{roundId}                     type, index, quota, status, advancedBibs, eliminatedBibs, version
      drafts/{judgeId}_{dance}           recall[], ranking{}, updatedAt (autosave)
      votes/{judgeId}_{dance}            recall[], ranking{}, submittedAt, locked
  auditLogs/{logId}                      actor, action, detail, before, after, createdAt
  published/{docId}                      hasil yang dipublikasikan (dibaca publik)
admins/{uid}                            email, role:"operator", active
```

### Ringkasan rules v3

- Operator: akses penuh hanya bila uid ada di `admins/{uid}` dan `active == true`.
- Juri: baca event/kategori/peserta/ronde; tulis **hanya** draft/votes miliknya,
  **hanya saat ronde `open`**, **hanya dari perangkat pemegang slot** nomor juri tersebut,
  **hanya pada kategori yang ditugaskan**; PIN divalidasi rules saat mode PIN aktif;
  suara `locked` tidak bisa diubah juri (operator bisa membuka kunci).
- Publik: hanya `events/{eid}/published` yang boleh dibaca tanpa login; tidak ada write publik.
- `catalog/*` hanya untuk operator.

## 9. Pengujian

```bash
npm test            # unit: scoring, eliminasi, katalog 116 baris, parity rules snippet (Vitest)
npm run test:rules  # tes rules di Firebase Emulator (butuh Java; dilewati otomatis tanpa emulator)
```

Hasil: **28/28 unit + 15/15 rules (emulator)** — rincian di `LAPORAN-AUDIT-PENGUJIAN.md`.

## 10. Deploy ke Vercel (SUDAH AKTIF)

- **Repo GitHub**: `saputraamanah999-dotcom/danceesport-judging` (branch `main`) — setiap push otomatis build & deploy.
- **URL produksi**: `https://danceesport-judging.vercel.app`
- Config web Firebase bersifat publik & dilindungi rules; fallback tertanam di `src/lib/firebase.ts` sehingga build Vercel jalan tanpa Environment Variables.
- **Wajib sekali:** matikan **Deployment Protection (SSO)** di Vercel, dan daftarkan domain ke Firebase Auth (Authorized domains).

## 11. Troubleshooting

| Gejala | Solusi |
| --- | --- |
| Login operator minta "Pasang Rules" | Panel sekali-klik: Salin Rules → Firebase Console → Publish → Coba Lagi. |
| Juri bisa pilih tapi **tidak bisa kirim** setelah update v3 | Rules v3 belum ter-deploy ATAU sesi lama belum login ulang (slot juri). |
| Juri tidak bisa masuk | Juri nonaktif / PIN salah saat mode PIN aktif / provider Anonymous belum diaktifkan. |
| Popup cetak tidak muncul | Izinkan popup untuk situs ini; laporan terbuka di tab baru dan langsung memanggil print. |
| Data tidak muncul realtime | Cek chip koneksi di header; Firestore persistent cache menyambung ulang sendiri. |
| `npm run test:rules` gagal | Jalankan emulator dulu: `npx firebase-tools emulators:start --only firestore`. |

## 12. Struktur proyek

```
├── firestore.rules            # rules v3 (operator/juri/publik + slot + tugas)
├── firestore.indexes.json
├── firebase.json
├── seed-firebase.js           # seed katalog 116 baris + master dance (preview/apply)
├── scripts/setup.ts           # npm run setup (opsional, PC)
├── PANDUAN.md                 # panduan operator & juri
├── LAPORAN-AUDIT-PENGUJIAN.md # audit + hasil pengujian
├── src/
│   ├── app/                   # / (lobby), /operator, /juri, /live/[eventId]
│   ├── components/operator/   # dashboard + 10 tab
│   ├── components/judge/      # tablet juri
│   ├── hooks/                 # useAntiCopy, useWakeLock/useFullscreen
│   └── lib/                   # firebase, types, scoring, elimination, actions,
│                              # eventContext, categoryCatalog (116 baris), printReport
├── tests/                     # vitest (scoring, elimination, catalog, rules snippet) + tes rules emulator
└── public/                    # manifest PWA, sw.js, icons
```

---

Dibangun di atas arsitektur v2 yang sudah teruji — identitas sistem & watermark:
**I Gede Yudi Septian Permana, S.Or., M.Pd** · Cloud Firestore Real-Time — **danceeco-650ec**.
