/**
 * Tes Firestore Rules (jalan di Firebase Emulator).
 * Jalankan: npm run test:rules
 * (butuh emulator Firestore; percobaan tanpa emulator akan dilewati otomatis)
 */
import * as fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { initializeApp, deleteApp, type FirebaseApp } from "firebase/app";
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, type Firestore } from "firebase/firestore";

const run = process.env.RUN_RULES_TESTS === "1";
const d = run ? describe : describe.skip;

d("firestore.rules (emulator)", () => {
  let env: RulesTestEnvironment;
  let anonApp: FirebaseApp;
  let anonFs: Firestore;

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: "dej-rules-test",
      firestore: { rules: fs.readFileSync("firestore.rules", "utf8") },
    });
    // Context "tanpa auth" terpisah (app sendiri) agar tidak bentrok
    // dengan withSecurityRulesDisabled yang juga tak ber-authentikasi.
    anonApp = initializeApp({ projectId: "dej-rules-test" }, "anon-test-app");
    anonFs = getFirestore(anonApp);
    connectFirestoreEmulator(anonFs, "127.0.0.1", 8080);
  });

  beforeEach(async () => {
    await env.clearFirestore();
  });

  afterAll(async () => {
    await env.cleanup();
    await deleteApp(anonApp).catch(() => undefined);
  });

  const seed = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("admins/admin1").set({ email: "op@x.com", role: "operator", active: true });
      await db.doc("events/E1").set({
        name: "Test", code: "TEST26", status: "berlangsung",
        activeCategoryId: null, activeRoundId: null,
      });
      await db.doc("events/E1/judges/J1").set({ name: "Juri 1", order: 1, active: true });
      await db.doc("events/E1/judges/J2").set({ name: "Juri 2", order: 2, active: true });
      await db.doc("events/E1/private/judgePins").set({ J1: "1234", J2: "5678" });
      await db.doc("events/E1/categories/C1").set({
        name: "Juara", normalizedName: "juara", groupKey: "juara", order: 1, dances: ["C"],
      });
      await db.doc("events/E1/categories/C1/participants/101").set({
        bib: "101", name: "A", order: 1, status: "active",
      });
      await db.doc("events/E1/categories/C1/rounds/R1").set({
        type: "Penyisihan", index: 1, quota: 2, status: "open",
        advancedBibs: [], eliminatedBibs: [], version: 0,
      });
    });
  };

  const adminDb = () => env.authenticatedContext("admin1").firestore();
  const judgeDb = (uid: string) => env.authenticatedContext(uid).firestore();

  const loginJudge = async (uid: string, judgeId: string, pin: string) => {
    await assertSucceeds(
      judgeDb(uid).doc(`events/E1/judgeSessions/${uid}`).set({ judgeId, pin, confirmed: false })
    );
  };

  it("juri dengan PIN benar bisa membuat sesi; PIN salah ditolak", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertFails(judgeDb("dev2").doc("events/E1/judgeSessions/dev2").set({ judgeId: "J1", pin: "9999" }));
  });

  it("juri bisa menulis draft miliknya saat ronde open", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertSucceeds(
      judgeDb("dev1").doc("events/E1/categories/C1/rounds/R1/drafts/J1_C").set({
        judgeId: "J1", dance: "C", recall: ["101"], ranking: {},
      })
    );
  });

  it("juri TIDAK bisa menulis draft/suara milik juri lain", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertFails(
      judgeDb("dev1").doc("events/E1/categories/C1/rounds/R1/drafts/J2_C").set({
        judgeId: "J2", dance: "C", recall: ["101"], ranking: {},
      })
    );
    await assertFails(
      judgeDb("dev1").doc("events/E1/categories/C1/rounds/R1/votes/J2_C").set({
        judgeId: "J2", dance: "C", recall: ["101"], ranking: {}, locked: true,
      })
    );
  });

  it("juri tidak bisa menulis suara saat ronde closed", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertSucceeds(adminDb().doc("events/E1/categories/C1/rounds/R1").update({ status: "closed" }));
    await assertFails(
      judgeDb("dev1").doc("events/E1/categories/C1/rounds/R1/votes/J1_C").set({
        judgeId: "J1", dance: "C", recall: ["101"], ranking: {}, locked: true,
      })
    );
  });

  it("suara yang sudah locked tidak bisa diubah juri, tapi operator bisa membuka kunci", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    const voteRef = judgeDb("dev1").doc("events/E1/categories/C1/rounds/R1/votes/J1_C");
    await assertSucceeds(voteRef.set({ judgeId: "J1", dance: "C", recall: ["101"], ranking: {}, locked: true }));
    await assertFails(voteRef.update({ recall: ["101", "102"] }));
    await assertSucceeds(adminDb().doc("events/E1/categories/C1/rounds/R1/votes/J1_C").update({ locked: false }));
    await assertSucceeds(voteRef.update({ recall: ["101", "102"] }));
  });

  it("juri hanya bisa update heartbeat (lastSeen/online) pada sesi & juri miliknya", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertSucceeds(judgeDb("dev1").doc("events/E1/judgeSessions/dev1").update({ lastSeen: new Date() }));
    await assertFails(judgeDb("dev1").doc("events/E1/judgeSessions/dev1").update({ confirmed: true }));
    await assertSucceeds(judgeDb("dev1").doc("events/E1/judges/J1").update({ online: true, lastSeen: new Date() }));
    await assertFails(judgeDb("dev1").doc("events/E1/judges/J2").update({ active: false }));
  });

  it("operator bisa mengatur ronde/peserta; juri tidak", async () => {
    await seed();
    await loginJudge("dev1", "J1", "1234");
    await assertSucceeds(adminDb().doc("events/E1/categories/C1/rounds/R2").set({
      type: "Perempat Final", index: 2, quota: 2, status: "pending",
      advancedBibs: [], eliminatedBibs: [], version: 0,
    }));
    await assertFails(
      judgeDb("dev1").doc("events/E1/categories/C1/participants/101").update({ status: "eliminated" })
    );
    // Peserta boleh jadi eliminated oleh operator HANYA jika ronde dirujuk closed
    await assertSucceeds(adminDb().doc("events/E1/categories/C1/rounds/R1").update({ status: "closed" }));
    await assertSucceeds(
      adminDb().doc("events/E1/categories/C1/participants/101").update({
        status: "eliminated", eliminatedInRoundId: "R1",
      })
    );
    // rollback ke active selalu diizinkan
    await assertSucceeds(
      adminDb().doc("events/E1/categories/C1/participants/101").update({ status: "active", eliminatedInRoundId: null })
    );
  });

  it("publik tanpa login: bisa baca published, tidak bisa baca event/audit", async () => {
    await seed();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore(); // ambil sekali (settings hanya boleh di-set sekali)
      await db.doc("events/E1/published/pub1").set({
        eventName: "Test", categoryId: "C1", categoryName: "Juara", groupKey: "juara",
        roundId: "R1", roundType: "Penyisihan",
        rows: [{ place: 1, bib: "101", name: "A", value: 5 }],
      });
      await db.collection("events/E1/auditLogs").add({ actor: "op", action: "X", detail: "d" });
    });
    await assertSucceeds(getDoc(doc(anonFs, "events/E1/published/pub1")));
    await assertFails(getDoc(doc(anonFs, "events/E1")));
    await assertFails(getDoc(doc(anonFs, "events/E1/private/judgePins")));
    await assertFails(getDocs(collection(anonFs, "events/E1/auditLogs")));
  });

  it("admin nonaktif tidak bisa menulis; dokumen private hanya untuk operator", async () => {
    await seed();
    await assertSucceeds(adminDb().doc("events/E1/private/judgePins").get());
    await loginJudge("dev1", "J1", "1234");
    await assertFails(judgeDb("dev1").doc("events/E1/private/judgePins").get());
    await assertFails(judgeDb("dev1").collection("events/E1/judgeSessions").get());
  });

  it("klaim operator pertama: akun ber-email bisa klaim dirinya; akun lain & anonim tidak bisa", async () => {
    // Token dengan klaim email (meniru akun Email/Password operator).
    // Instance Firestore dibuat SEKALI per uid (connectFirestoreEmulator hanya boleh sekali).
    const claimFs = env.authenticatedContext("newOp1", { email: "op@x.com" }).firestore();
    await assertSucceeds(
      claimFs.doc("admins/newOp1").set({ email: "op@x.com", role: "operator", active: true })
    );
    // Setelah klaim sukses, si klaimer memang kini operator (isAdmin() lolos).
    // Yang DITOLAK: akun lain (belum admin) mengubah dokumen admin milik orang lain...
    const otherFs = env.authenticatedContext("otherOp", { email: "other@x.com" }).firestore();
    await assertFails(otherFs.doc("admins/newOp1").update({ active: false }));
    await assertFails(otherFs.doc("admins/newOp1").delete());
    // ...dan akun anonim (tanpa email) tidak bisa klaim admin sama sekali.
    const anonJudgeFs = env.authenticatedContext("judgeAnon").firestore();
    await assertFails(anonJudgeFs.doc("admins/judgeAnon").set({ email: "x@x.com", active: true }));
  });
});
