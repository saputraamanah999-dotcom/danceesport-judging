#!/usr/bin/env node
/**
 * ============================================================================
 * SEED FIREBASE — Dancesport E-Judging & Scrutineering (spesifikasi V2 bagian O)
 * ============================================================================
 * Mengisi data awal ke project Firebase "danceeco-650ec":
 *   1. catalog/categories   : SELURUH 116 baris pasangan kategori-dance dari dokumen
 *                             "nama kategori.doc" (38 kelompok kategori multi-dance),
 *                             ejaan asli dipertahankan (Syncronize, Solo Resing Star, dll).
 *   2. catalog/dances       : master dance (C, R, S, J, PD, W, T, SF, QS, VW).
 *   3. catalog/eventTemplate: deskripsi struktur event/ronde/juri/peserta (referensi operator).
 *   4. OPSIONAL --with-demo-event=KODE : membuat skeleton event (master dance per event,
 *      juri 1..N bila --judges=N, PIN bersama bila --pin=XXXX, tanpa peserta/kategori —
 *      operator tinggal mengimpor kategori & memasukkan peserta lewat aplikasi).
 *
 * CARA PAKAI (butuh Node 18+ dan service account):
 *   1. Firebase Console → Project settings → Service accounts → Generate new private key
 *      → simpan sebagai serviceAccountKey.json di root proyek (sudah masuk .gitignore).
 *   2. npm install  (mengunduh firebase-admin)
 *   3. node seed-firebase.js                 -> MODE PREVIEW (tidak menulis apa pun)
 *      node seed-firebase.js --apply         -> tulis katalog ke Firestore
 *      node seed-firebase.js --apply --force -> tulis ulang katalog (timpa dokumen katalog)
 *      node seed-firebase.js --apply --with-demo-event=DANCECO026 --judges=6 --pin=1234
 *
 * SIFAT:
 *   - TIDAK berjalan otomatis saat website dibuka (file Node terpisah).
 *   - Idempoten: dokumen katalog yang sudah ada DILEWATI kecuali --force.
 *   - Tidak pernah menyentuh data kompetisi yang sudah ada (events/* tidak diubah
 *     kecuali skeleton event baru yang Anda minta lewat flag).
 *   - Laporan jumlah data yang berhasil diimpor + penanganan kesalahan yang jelas.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

// ---------------------------------------------------------------------------
// DATA SUMBER — 116 baris "nama kategori.doc" (3 halaman), urutan & ejaan asli.
// Sama dengan src/lib/categoryCatalog.ts (dijaga sinkron; sumber import di aplikasi).
// ---------------------------------------------------------------------------
const CATEGORY_ROWS = [
  ["Syllabus U 7", "C"], ["Syllabus U 7", "R"], ["Syllabus U 7", "J"],
  ["Syllabus U 9", "C"], ["Syllabus U 9", "R"], ["Syllabus U 9", "J"],
  ["Syllabus U 12", "C"], ["Syllabus U 12", "R"], ["Syllabus U 12", "J"],
  ["Syllabus Umum", "C"], ["Syllabus Umum", "R"], ["Syllabus Umum", "J"],
  ["Grup Syllabus U 10", "C"], ["Grup Syllabus U 10", "R"], ["Grup Syllabus U 10", "J"],
  ["Grup Syllabus Umum", "C"], ["Grup Syllabus Umum", "R"], ["Grup Syllabus Umum", "J"],
  ["Line Dancesport Lama U 10", "C"], ["Line Dancesport Lama U 13", "C"], ["Line Dancesport Lama Umum", "C"],
  ["Line Dancesport Lama U 10", "J"], ["Line Dancesport Lama U 13", "J"], ["Line Dancesport Lama Umum", "J"],
  ["Line Dancesport U 10", "C,J"], ["Line Dancesport U 13", "C,J"], ["Line Dancesport Umum", "C,J"],
  ["Line Dancesport U 10", "S,R"], ["Line Dancesport U 13", "S,R"], ["Line Dancesport Umum", "S,R"],
  ["Line Dancesport U 10 2026", "C"], ["Line Dancesport U 13 2026", "C"], ["Line Dancesport Umum 2026", "C"],
  ["Line Dancesport U 10 2026", "S"], ["Line Dancesport U 13 2026", "S"], ["Line Dancesport Umum 2026", "S"],
  ["Solo Novice A", "C,J"],
  ["Solo Dance U 10", "C"], ["Solo Dance U 12", "C"], ["Solo Dance Umum", "C"],
  ["Solo Dance Umum", "C"],
  ["Solo Dance U 12", "S"], ["Solo Dance Umum", "S"],
  ["Solo Novice B", "S,R"], ["Solo Dance Umum", "R"], ["Solo Pre Amateur", "C,R,J"],
  ["Solo Dance U 12", "PD"], ["Solo Dance Umum", "PD"], ["Solo Rising Star", "C,S,R,J"],
  ["Solo Dance U 10", "J"], ["Solo Dance U 12", "J"], ["Solo Dance Umum", "J"],
  ["Solo Amateur", "C,S,R,PD,J"],
  ["Syncronize U 10", "C"], ["Syncronize U 12", "C,J"], ["Syncronize U Umum", "C,J"],
  ["Syncronize U 12 2026", "C"], ["Syncronize U Umum 2026", "C"], ["Syncronize U 10", "J"],
  ["Syncronize U 12", "S,R"], ["Syncronize U Umum", "S,R"],
  ["Syncronize U 12 2026", "S"], ["Syncronize U Umum 2026", "S"],
  ["Novice A", "C,J"], ["FFA", "C"], ["Junior U 14", "C"],
  ["FFA", "S"], ["Junior U 14", "S"],
  ["Novice B", "S,R"], ["FFA", "R"], ["Junior U 14", "R"],
  ["FFA", "J"], ["Junior U 14", "J"],
  ["Pre Amateur", "C,R,J"],
  ["Solo Novice A", "W,QS"],
  ["Solo Dance U 10", "W"], ["Solo Dance U 12", "W"], ["Solo Dance Umum", "W"],
  ["Solo Novice B", "T,SF"],
  ["Solo Dance U 10", "T"], ["Solo Dance U 12", "T"], ["Solo Dance Umum", "T"],
  ["Solo Pre Amateur", "W,T,QS"],
  ["Solo Dance U 12", "SF"], ["Solo Dance Umum", "SF"],
  ["Solo Dance U 12", "VW"], ["Solo Dance Umum", "VW"],
  ["Solo Resing Star", "W,T,SF,QS"],
  ["Solo Dance U 10", "QS"], ["Solo Dance U 12", "QS"], ["Solo Dance Umum", "QS"],
  ["Solo Amateur", "W,T,SF,VW,QS"],
  ["Novice A", "W,QS"],
  ["Syncronize U 12", "W"], ["Syncronize Umum", "W"],
  ["Novice B", "T,SF"],
  ["Syncronize U 12", "QS"], ["Syncronize Umum", "QS"],
  ["FFA", "W"], ["FFA", "T"],
  ["Junior U 14", "W"], ["Junior U 14", "T"],
  ["Syncronize U 12 2026", "W"], ["Syncronize Umum 2026", "W"],
  ["FFA", "SF"], ["FFA", "VW"], ["Junior U 14", "SF"],
  ["FFA", "QS"], ["Junior U 14", "QS"],
  ["Syncronize U 12 2026", "T"], ["Syncronize Umum 2026", "T"],
  ["Pre Amateur", "W,T,QS"],
  ["Rising Star", "W,T,SF,QS"], ["Rising Star", "C,S,R,J"],
  ["Amateur", "W,T,SF,VW,QS"], ["Amateur", "C,S,R,PD,J"],
];

const MASTER_DANCES = [
  { code: "C", name: "Cha Cha" },
  { code: "R", name: "Rumba" },
  { code: "S", name: "Samba" },
  { code: "J", name: "Jive" },
  { code: "PD", name: "Paso Doble" },
  { code: "W", name: "Waltz" },
  { code: "T", name: "Tango" },
  { code: "SF", name: "Slow Foxtrot" },
  { code: "QS", name: "Quickstep" },
  { code: "VW", name: "Viennese Waltz" },
];

// ---------------------------------------------------------------------------
// Parsing args + pengelompokan katalog
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const FORCE = args.includes("--force");
const demoArg = args.find((a) => a.startsWith("--with-demo-event="));
const DEMO_EVENT = demoArg ? demoArg.split("=")[1].trim().toUpperCase() : null;
const judgesArg = args.find((a) => a.startsWith("--judges="));
const DEMO_JUDGES = judgesArg ? Math.max(0, Math.min(40, parseInt(judgesArg.split("=")[1], 10) || 0)) : 6;
const pinArg = args.find((a) => a.startsWith("--pin="));
const DEMO_PIN = pinArg ? pinArg.split("=")[1].trim() : "";
const SERVICE_KEY = (args.find((a) => a.startsWith("--service-account=")) || "").split("=")[1] || "serviceAccountKey.json";

function normalizeName(raw) {
  return raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/[^\p{L}\p{N} ]/gu, "").trim();
}

const groups = new Map();
CATEGORY_ROWS.forEach(([name, dancesStr], i) => {
  const dances = dancesStr.split(",").map((s) => s.trim()).filter(Boolean);
  const g = groups.get(name) || { name, dances: [], lines: [] };
  for (const d of dances) if (!g.dances.includes(d)) g.dances.push(d);
  g.lines.push(i + 1);
  groups.set(name, g);
});
const GROUPS = [...groups.values()];

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  console.log("== SEED FIREBASE :: Dancesport E-Judging ==");
  console.log(`Mode           : ${APPLY ? "APPLY (menulis ke Firestore)" : "PREVIEW (tidak menulis; tambahkan --apply untuk menulis)"}`);
  if (FORCE && !APPLY) console.log("[INFO] --force diabaikan karena tidak ada --apply");
  console.log(`Demo event     : ${DEMO_EVENT || "-"}${DEMO_EVENT ? ` (juri ${DEMO_JUDGES}, PIN ${DEMO_PIN ? "diatur" : "tanpa"})` : ""}`);
  console.log("");

  // ---------- katalog (selalu ditampilkan) ----------
  console.log(`Katalog kategori : ${CATEGORY_ROWS.length} baris -> ${GROUPS.length} kelompok kategori`);
  console.log(`Master dance     : ${MASTER_DANCES.length} kode (${MASTER_DANCES.map((d) => d.code).join(", ")})`);
  console.log("");

  const keyPath = path.resolve(process.cwd(), SERVICE_KEY);
  if (!fs.existsSync(keyPath)) {
    console.error("[ERROR] File service account tidak ditemukan: " + keyPath);
    console.error("Cara mendapatkan:");
    console.error("  Firebase Console > Project settings > Service accounts > Generate new private key");
    console.error("  Simpan sebagai serviceAccountKey.json di root proyek (sudah di .gitignore).");
    console.error("Atau pakai --service-account=/path/ke/key.json");
    process.exit(1);
  }

  let admin;
  try {
    admin = require("firebase-admin");
  } catch (e) {
    console.error("[ERROR] Paket firebase-admin belum terpasang. Jalankan: npm install");
    process.exit(1);
  }

  const serviceAccount = JSON.parse(fs.readFileSync(keyPath, "utf8"));
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  const db = admin.firestore();
  const projectId = serviceAccount.project_id;
  console.log(`Project Firebase: ${projectId}`);
  console.log("");

  const report = { catalog: { written: 0, skipped: 0 }, dances: { written: 0, skipped: 0 }, demoEvent: null, judges: 0 };

  // ---------- 1. katalog kategori ----------
  const catRef = db.collection("catalog").doc("categories");
  const catSnap = await catRef.get();
  if (catSnap.exists && !FORCE) {
    report.catalog.skipped = 1;
    console.log("[SKIP] catalog/categories sudah ada (tidak ditimpa). Pakai --force untuk menimpa.");
  } else {
    const payload = {
      rows: CATEGORY_ROWS.map(([name, dances], i) => ({ line: i + 1, name, dances: dances.split(",").map((s) => s.trim()) })),
      groups: GROUPS.map((g) => ({ name: g.name, dances: g.dances, lines: g.lines, normalizedName: normalizeName(g.name) })),
      rowCount: CATEGORY_ROWS.length,
      groupCount: GROUPS.length,
      source: "nama kategori.doc (3 halaman, ejaan asli dipertahankan)",
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (APPLY) {
      await catRef.set(payload);
      report.catalog.written = 1;
      console.log(`[OK] catalog/categories ditulis (${CATEGORY_ROWS.length} baris, ${GROUPS.length} kelompok)`);
    } else {
      console.log(`[PREVIEW] catalog/categories akan berisi ${CATEGORY_ROWS.length} baris / ${GROUPS.length} kelompok`);
    }
  }

  // ---------- 2. master dance ----------
  const danceRef = db.collection("catalog").doc("dances");
  const danceSnap = await danceRef.get();
  if (danceSnap.exists && !FORCE) {
    report.dances.skipped = 1;
    console.log("[SKIP] catalog/dances sudah ada (tidak ditimpa). Pakai --force untuk menimpa.");
  } else {
    if (APPLY) {
      await danceRef.set({ dances: MASTER_DANCES, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      report.dances.written = 1;
      console.log(`[OK] catalog/dances ditulis (${MASTER_DANCES.length} dance)`);
    } else {
      console.log(`[PREVIEW] catalog/dances akan berisi ${MASTER_DANCES.length} dance`);
    }
  }

  // ---------- 3. template struktur event (dokumentasi) ----------
  if (APPLY) {
    await db.collection("catalog").doc("eventTemplate").set({
      description: "Struktur data event yang dibuat aplikasi (bukan data kompetisi)",
      structure: {
        "events/{eventId}": "name, code, status(draft|persiapan|berlangsung|selesai|publikasi), activeCategoryId, activeRoundId, pointsTable, date, location, description, pinRequired",
        "events/{eventId}/dances/{code}": "code, name, active, order (master dance per event)",
        "events/{eventId}/judges/{judgeId}": "name, order, active, allowedCategories[], lastSeen, online",
        "events/{eventId}/private/judgePins": "map judgeId -> PIN (hanya operator)",
        "events/{eventId}/judgeSessions/{uid}": "judgeId, pin?, confirmed, lastSeen (sesi per perangkat)",
        "events/{eventId}/judgeSlots/{judgeId}": "uid, at (slot sesi aktif; anti-spoofing)",
        "events/{eventId}/categories/{catId}": "name, normalizedName, groupKey, order, dances[], active, sourceLines[]",
        ".../participants/{bib}": "bib, name, order, status(active|eliminated), eliminatedInRoundId",
        ".../rounds/{roundId}": "type, index, quota, status, advancedBibs, eliminatedBibs, version",
        ".../rounds/{roundId}/drafts/{judgeId}_{dance}": "recall[], ranking{}, updatedAt (autosave)",
        ".../rounds/{roundId}/votes/{judgeId}_{dance}": "recall[], ranking{}, submittedAt, locked",
        "events/{eventId}/auditLogs/{logId}": "actor, action, detail, before, after, createdAt",
        "events/{eventId}/published/{docId}": "hasil yang dipublikasikan ke layar publik",
      },
      rounds: ["Penyisihan", "Perempat Final", "Semi Final", "Final"],
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log("[OK] catalog/eventTemplate ditulis (dokumentasi struktur)");
  } else {
    console.log("[PREVIEW] catalog/eventTemplate (dokumentasi struktur event) akan ditulis");
  }

  // ---------- 4. skeleton event opsional ----------
  if (DEMO_EVENT) {
    if (!/^[A-Z0-9_-]{3,24}$/.test(DEMO_EVENT)) {
      console.error(`[ERROR] Kode event tidak valid: ${DEMO_EVENT} (3-24 huruf besar/angka/-/_)`);
      process.exit(1);
    }
    const dup = await db.collection("events").where("code", "==", DEMO_EVENT).limit(1).get();
    if (!dup.empty) {
      console.log(`[SKIP] Event dengan kode ${DEMO_EVENT} sudah ada (${dup.docs[0].id}) - skeleton tidak dibuat.`);
    } else {
      if (APPLY) {
        const evRef = db.collection("events").doc();
        const batch = db.batch();
        batch.set(evRef, {
          name: DEMO_EVENT,
          code: DEMO_EVENT,
          status: "persiapan",
          activeCategoryId: null,
          activeRoundId: null,
          pointsTable: [7, 5, 4, 3, 2, 1],
          date: "",
          location: "",
          description: "Dibuat oleh seed-firebase.js — silakan diedit lewat dashboard operator",
          pinRequired: DEMO_PIN ? true : false,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        MASTER_DANCES.forEach((d, i) => {
          batch.set(evRef.collection("dances").doc(d.code), { code: d.code, name: d.name, active: true, order: i + 1 });
        });
        batch.set(evRef.collection("counters").doc("main"), { nextCategoryOrder: 1, nextParticipantOrder: 1 });
        await batch.commit();

        if (DEMO_JUDGES > 0) {
          const batch2 = db.batch();
          const pinMap = {};
          for (let i = 1; i <= DEMO_JUDGES; i++) {
            const jRef = evRef.collection("judges").doc();
            batch2.set(jRef, { name: `Juri ${i}`, order: i, active: true, createdAt: admin.firestore.FieldValue.serverTimestamp(), lastSeen: null, online: false });
            if (DEMO_PIN) pinMap[jRef.id] = DEMO_PIN;
          }
          if (Object.keys(pinMap).length > 0) {
            batch2.set(evRef.collection("private").doc("judgePins"), pinMap, { merge: true });
          }
          await batch2.commit();
          report.judges = DEMO_JUDGES;
        }
        report.demoEvent = evRef.id;
        console.log(`[OK] Event skeleton dibuat: ${evRef.id} (kode ${DEMO_EVENT}, ${DEMO_JUDGES} juri, master dance)`);
        console.log("     Lanjutkan di aplikasi: impor kategori (tab Kategori), impor peserta (tab Peserta), buat ronde.");
      } else {
        console.log(`[PREVIEW] Event skeleton dengan kode ${DEMO_EVENT} + ${DEMO_JUDGES} juri akan dibuat`);
      }
    }
  }

  // ---------- laporan akhir ----------
  console.log("");
  console.log("== LAPORAN SEED ==");
  console.log(`Katalog kategori : ${report.catalog.written ? "DITULIS" : report.catalog.skipped ? "DILEWATI (sudah ada)" : "preview saja"}`);
  console.log(`Master dance     : ${report.dances.written ? "DITULIS" : report.dances.skipped ? "DILEWATI (sudah ada)" : "preview saja"}`);
  console.log(`Skeleton event   : ${report.demoEvent ? `${report.demoEvent} (${report.judges} juri)` : DEMO_EVENT ? "sudah ada / dilewati" : "-"}`);
  console.log("");
  console.log("Langkah selanjutnya (bila belum):");
  console.log("  1. firebase deploy --only firestore:rules,firestore:indexes   (atau panel 'Pasang Rules' di /operator)");
  console.log("  2. npm run dev / deploy Vercel");
  console.log("  3. Login operator -> tab Kategori -> 'Impor dari Katalog' (116 baris siap dipakai).");
  process.exit(0);
}

main().catch((err) => {
  console.error("[FATAL]", err && err.message ? err.message : err);
  process.exit(1);
});
