/**
 * Setup otomatis Dancesport E-Judging.
 * Jalankan: npm run setup
 *
 * Yang dilakukan:
 *  1. Membaca serviceAccountKey.json (Firebase Console > Project settings > Service accounts)
 *  2. Membaca .env.setup (ADMIN_EMAIL / ADMIN_PASSWORD)
 *  3. Membuat/memperbarui akun operator di Firebase Auth + dokumen admins/{uid}
 *  4. Membuat dokumen awal supaya collection events & admins langsung ada
 *     (events/__bootstrap - dibuang dari tampilan aplikasi, TIDAK mengubah data produksi)
 *  5. Memeriksa provider Email/Password & Anonymous di Authentication
 *  6. Memeriksa apakah firestore.rules yang ter-deploy sama dengan file lokal
 *
 * TIDAK menyemai kategori/peserta/juri - semuanya dibuat operator di aplikasi.
 */
import * as fs from "node:fs";
import * as path from "node:path";

interface EnvSetup {
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
}

function parseEnvFile(filePath: string): EnvSetup {
  const out: EnvSetup = {};
  if (!fs.existsSync(filePath)) return out;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1] as keyof EnvSetup] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

function normalizeRules(s: string): string {
  return s.replace(/\r\n/g, "\n").trim();
}

async function main(): Promise<void> {
  const root = process.cwd();
  console.log("== Dancesport E-Judging :: Setup ==");

  // ---------- 1. service account ----------
  const keyPathEnv = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const keyPath = keyPathEnv
    ? path.resolve(root, keyPathEnv)
    : path.join(root, "serviceAccountKey.json");
  if (!fs.existsSync(keyPath)) {
    console.error("\n[ERROR] serviceAccountKey.json tidak ditemukan di root proyek.");
    console.error("Cara mendapatkan:");
    console.error("  1. Buka Firebase Console > Project settings > Service accounts");
    console.error("  2. Klik 'Generate new private key' -> simpan sebagai serviceAccountKey.json");
    console.error("  3. Pastikan file sudah masuk .gitignore (sudah diatur).\n");
    process.exit(1);
  }

  // ---------- 2. env setup ----------
  const env = { ...parseEnvFile(path.join(root, ".env.setup")), ...process.env } as EnvSetup & Record<string, string>;
  const adminEmail = env.ADMIN_EMAIL;
  const adminPassword = env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    console.error("\n[ERROR] ADMIN_EMAIL / ADMIN_PASSWORD tidak ditemukan.");
    console.error("Buat file .env.setup (lihat .env.setup.example) lalu jalankan ulang.\n");
    process.exit(1);
  }

  // ---------- init admin SDK ----------
  const { cert, initializeApp } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  const { getFirestore, FieldValue } = await import("firebase-admin/firestore");

  const serviceAccount = JSON.parse(fs.readFileSync(keyPath, "utf8"));
  const projectId: string = serviceAccount.project_id;
  const app = initializeApp({ credential: cert(serviceAccount) });
  const auth = getAuth(app);
  const db = getFirestore(app);

  console.log(`Project Firebase : ${projectId}`);
  console.log(`Akun operator    : ${adminEmail}`);

  // ---------- 3. akun operator ----------
  let uid: string;
  try {
    const existing = await auth.getUserByEmail(adminEmail);
    await auth.updateUser(existing.uid, { password: adminPassword, disabled: false });
    uid = existing.uid;
    console.log(`[OK] Akun sudah ada, password diperbarui (uid: ${uid})`);
  } catch (err: unknown) {
    const code = (err as { code?: string }).code ?? "";
    if (code === "auth/user-not-found") {
      const created = await auth.createUser({ email: adminEmail, password: adminPassword, emailVerified: true, disabled: false });
      uid = created.uid;
      console.log(`[OK] Akun operator dibuat (uid: ${uid})`);
    } else {
      console.error("\n[ERROR] Gagal membuat akun operator.");
      if (code.includes("password") || code.includes("weak")) {
        console.error("Password terlalu lemah menurut Firebase Auth. Gunakan minimal 6 karakter.");
      }
      console.error(String(err));
      console.error("\nPetunjuk: pastikan Sign-in method 'Email/Password' SUDAH diaktifkan di");
      console.error("Firebase Console > Authentication > Sign-in method.\n");
      process.exit(1);
    }
  }

  // ---------- 4. dokumen admins + bootstrap ----------
  await db.collection("admins").doc(uid).set(
    {
      email: adminEmail,
      role: "operator",
      active: true,
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  console.log("[OK] admins/" + uid + " tersimpan (collection 'admins' kini ada)");

  await db.collection("events").doc("__bootstrap").set(
    {
      __bootstrap: true,
      note: "Dokumen teknis setup - diabaikan aplikasi. Boleh dihapus manual.",
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  console.log("[OK] events/__bootstrap tersimpan (collection 'events' kini ada)");
  console.log("     (Tidak ada kategori/peserta/juri yang disemai - dibuat lewat aplikasi.)");

  // ---------- 5. cek provider Authentication ----------
  let providersChecked = false;
  try {
    const authAny = auth as unknown as {
      getProjectConfig?: () => Promise<{ signIn?: { email?: { enabled?: boolean }; anonymous?: { enabled?: boolean } } }>;
      projectConfigManager?: () => { getProjectConfig: () => Promise<{ signIn?: { email?: { enabled?: boolean }; anonymous?: { enabled?: boolean } } }> };
    };
    let cfg: { signIn?: { email?: { enabled?: boolean }; anonymous?: { enabled?: boolean } } } | undefined;
    if (typeof authAny.getProjectConfig === "function") {
      cfg = await authAny.getProjectConfig();
    } else if (typeof authAny.projectConfigManager === "function") {
      cfg = await authAny.projectConfigManager().getProjectConfig();
    }
    if (cfg?.signIn) {
      providersChecked = true;
      const emailOn = cfg.signIn.email?.enabled === true;
      const anonOn = cfg.signIn.anonymous?.enabled === true;
      console.log(`[INFO] Sign-in Email/Password : ${emailOn ? "AKTIF" : "BELUM AKTIF"}`);
      console.log(`[INFO] Sign-in Anonymous      : ${anonOn ? "AKTIF" : "BELUM AKTIF"}`);
      if (!emailOn || !anonOn) {
        console.error("\n[PERLU TINDAKAN] Aktifkan di Firebase Console:");
        console.error("  Authentication > Sign-in method >");
        if (!emailOn) console.error("   - Email/Password  -> Enable");
        if (!anonOn) console.error("   - Anonymous       -> Enable");
        console.error("Lalu jalankan ulang `npm run setup` bila perlu.\n");
      }
    }
  } catch {
    // projectConfig butuh Identity Platform di beberapa project - abaikan bila tak tersedia
  }
  if (!providersChecked) {
    console.log("[INFO] Tidak bisa memverifikasi provider otomatis. Pastikan manual di");
    console.log("       Firebase Console > Authentication > Sign-in method:");
    console.log("       - Email/Password : Enable");
    console.log("       - Anonymous      : Enable");
  }

  // ---------- 6. cek rules ter-deploy ----------
  try {
    const cred = app.options.credential as unknown as { getAccessToken: () => Promise<{ access_token?: string; accessToken?: string }> };
    const tokenRes = await cred.getAccessToken();
    const accessToken = tokenRes.access_token ?? tokenRes.accessToken;
    if (!accessToken) throw new Error("token kosong");
    const relRes = await fetch(`https://firebaserules.googleapis.com/v1/projects/${projectId}/releases/cloud.firestore`);
    const rel = (await relRes.json()) as { rulesetName?: string; error?: { message?: string } };
    if (!rel.rulesetName) throw new Error(rel.error?.message ?? "release cloud.firestore tidak ditemukan");
    const rsRes = await fetch(`https://firebaserules.googleapis.com/v1/${rel.rulesetName}`);
    const rs = (await rsRes.json()) as { source?: { files?: { content?: string }[] } };
    const deployed = rs.source?.files?.map((f) => f.content ?? "").join("\n") ?? "";
    const localRules = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");
    if (normalizeRules(deployed) === normalizeRules(localRules)) {
      console.log("[OK] firestore.rules ter-deploy SAMA dengan file lokal");
    } else {
      console.warn("[WARN] firestore.rules ter-deploy BERBEDA dari file lokal!");
      console.warn("       Jalankan: npm run deploy:firebase");
    }
  } catch (err) {
    console.warn("[WARN] Tidak dapat memeriksa rules ter-deploy:", String(err));
    console.warn("       Jalankan manual: npm run deploy:firebase");
  }

  // ---------- selesai ----------
  console.log("\n== Setup selesai ==");
  console.log("Langkah berikutnya:");
  console.log("  1. npm run deploy:firebase   (deploy rules + indexes)");
  console.log("  2. npm run dev               (buka http://localhost:3000)");
  console.log("  3. Login operator dengan email & password dari .env.setup\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exit(1);
});
