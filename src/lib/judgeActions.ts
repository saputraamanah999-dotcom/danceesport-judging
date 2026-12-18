/**
 * Aksi juri: login DUA LANGKAH sesuai spesifikasi V2 bagian B.2 & G:
 *   1) cari event berdasarkan KODE LOMBA -> tampilkan daftar nomor juri (tombol),
 *   2) juri pilih nomor juri -> (PIN bila diaktifkan operator) -> MASUK.
 * Tidak ada registrasi akun juri; identitas sesi = Firebase Anonymous Auth + slot sesi
 * (judgeSlots/{judgeId}) sehingga satu nomor juri hanya aktif pada satu perangkat —
 * pengambilalihan sesi yang aman, perangkat lama otomatis terkunci.
 * Heartbeat, autosave draft (debounce di UI), cadangan IndexedDB, kirim suara (locked).
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { signInAnonymously } from "firebase/auth";
import { getAuthClient, getDb } from "./firebase";
import type { JudgeDoc, WithId } from "./types";

export interface JudgeLoginResult {
  eventId: string;
  eventName: string;
  judgeId: string;
  judgeName: string;
}

export interface JudgePick {
  id: string;
  order: number;
  name: string;
  active: boolean;
}

/**
 * LANGKAH 1 — cari event berdasarkan kode lomba.
 * Anonymous auth dilakukan di sini agar rules mengizinkan baca daftar juri.
 * Mengembalikan info event + daftar nomor juri yang dibuat operator (urut nomor).
 */
export async function lookupEventByCode(
  code: string
): Promise<{ eventId: string; eventName: string; pinRequired: boolean; judges: JudgePick[] }> {
  const db = getDb();
  const auth = getAuthClient();
  if (!auth.currentUser) {
    await signInAnonymously(auth);
  }
  const clean = code.trim().toUpperCase();
  if (!clean) throw new Error("Masukkan kode lomba terlebih dahulu");
  const evSnap = await getDocs(query(collection(db, "events"), where("code", "==", clean), limit(1)));
  if (evSnap.empty) throw new Error(`Kode lomba "${clean}" tidak ditemukan`);
  const evDoc = evSnap.docs[0];
  const ev = evDoc.data() as { name?: string; pinRequired?: boolean };
  const jSnap = await getDocs(query(collection(db, "events", evDoc.id, "judges"), orderBy("order")));
  const judges: JudgePick[] = jSnap.docs.map((d) => {
    const j = d.data() as JudgeDoc;
    return { id: d.id, order: j.order, name: j.name, active: j.active !== false };
  });
  return {
    eventId: evDoc.id,
    eventName: ev.name ?? clean,
    pinRequired: ev.pinRequired === true,
    judges,
  };
}

/**
 * LANGKAH 2 — masuk sebagai juri terpilih.
 * PIN dikosongkan bila event memakai mode tanpa PIN (operator mengatur).
 * Setelah validasi, slot sesi diambil alih oleh perangkat ini (judgeSlots/{judgeId}).
 */
export async function loginJudge(input: { eventId: string; judgeId: string; judgeOrder: number; pin: string }): Promise<JudgeLoginResult> {
  const db = getDb();
  const auth = getAuthClient();
  if (!auth.currentUser) {
    await signInAnonymously(auth);
  }
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Gagal masuk anonim - coba lagi");

  const evSnap = await getDoc(doc(db, "events", input.eventId));
  if (!evSnap.exists()) throw new Error("Event tidak ditemukan");
  const eventName = (evSnap.data() as { name?: string }).name ?? "";

  const judgeRef = doc(db, "events", input.eventId, "judges", input.judgeId);
  const judgeSnap = await getDoc(judgeRef);
  if (!judgeSnap.exists()) throw new Error(`Juri nomor ${input.judgeOrder} tidak ditemukan pada lomba ini`);
  const judgeData = judgeSnap.data() as { name?: string; active?: boolean };
  if (judgeData.active === false) throw new Error(`Juri nomor ${input.judgeOrder} sedang dinonaktifkan operator`);

  // V3.1 auto-konfirmasi: bila ronde aktif sedang OPEN, juri yang baru masuk langsung
  // bisa menilai — operator tidak perlu mengonfirmasi ulang per perangkat di tengah lomba.
  const evData = (evSnap.data() ?? {}) as { activeCategoryId?: string | null; activeRoundId?: string | null };
  let roundOpenNow = false;
  if (evData.activeCategoryId && evData.activeRoundId) {
    const rSnap = await getDoc(doc(db, "events", input.eventId, "categories", evData.activeCategoryId, "rounds", evData.activeRoundId));
    roundOpenNow = (rSnap.data() as { status?: string } | undefined)?.status === "open";
  }

  try {
    await setDoc(doc(db, "events", input.eventId, "judgeSessions", uid), {
      judgeId: judgeRef.id,
      ...(input.pin ? { pin: input.pin.trim() } : {}),
      confirmed: roundOpenNow,
      createdAt: serverTimestamp(),
    });
  } catch {
    throw new Error(
      input.pin
        ? "PIN salah atau juri tidak aktif. Periksa PIN dari operator."
        : "Tidak bisa masuk: juri tidak aktif atau rules belum terpasang."
    );
  }

  // Slot sesi: perangkat ini mengambil alih nomor juri (perangkat lama terkunci otomatis).
  await setDoc(
    doc(db, "events", input.eventId, "judgeSlots", judgeRef.id),
    { uid, at: serverTimestamp() },
    { merge: true }
  );

  // Tandai juri online saat login (heartbeat lanjutan hanya menyentuh sesi)
  updateDoc(judgeRef, { online: true, lastSeen: serverTimestamp() }).catch(() => undefined);

  return {
    eventId: input.eventId,
    eventName,
    judgeId: judgeRef.id,
    judgeName: judgeData.name ?? `Juri ${input.judgeOrder}`,
  };
}

export async function heartbeat(eventId: string): Promise<void> {
  const auth = getAuthClient();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    await updateDoc(doc(getDb(), "events", eventId, "judgeSessions", uid), {
      lastSeen: serverTimestamp(),
      online: true,
    });
  } catch {
    // offline: akan terkirim saat kembali (persistent cache)
  }
}

export async function endSession(eventId: string): Promise<void> {
  const auth = getAuthClient();
  const uid = auth.currentUser?.uid;
  if (uid) {
    await deleteDoc(doc(getDb(), "events", eventId, "judgeSessions", uid)).catch(() => undefined);
  }
  await auth.signOut().catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Autosave draft + cadangan IndexedDB
// ---------------------------------------------------------------------------

export interface DraftData {
  recall: string[];
  ranking: Record<string, number>;
}

export async function saveDraft(eventId: string, catId: string, roundId: string, judgeId: string, dance: string, data: DraftData): Promise<void> {
  await setDoc(
    doc(getDb(), "events", eventId, "categories", catId, "rounds", roundId, "drafts", `${judgeId}_${dance}`),
    { judgeId, dance, recall: data.recall, ranking: data.ranking, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function submitVote(eventId: string, catId: string, roundId: string, judgeId: string, dance: string, data: DraftData): Promise<void> {
  await setDoc(
    doc(getDb(), "events", eventId, "categories", catId, "rounds", roundId, "votes", `${judgeId}_${dance}`),
    { judgeId, dance, recall: data.recall, ranking: data.ranking, submittedAt: serverTimestamp(), locked: true }
  );
}

// ---------------- IndexedDB backup ----------------

const DB_NAME = "dej-offline";
const STORE = "drafts";

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbKey(eventId: string, roundId: string, judgeId: string, dance: string): string {
  return `${eventId}|${roundId}|${judgeId}|${dance}`;
}

export async function backupDraft(eventId: string, roundId: string, judgeId: string, dance: string, data: DraftData): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ ...data, savedAt: Date.now() }, idbKey(eventId, roundId, judgeId, dance));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB tak tersedia - autosave Firestore tetap jalan
  }
}

export interface BackupResult extends DraftData {
  savedAt: number;
}

export async function restoreDraft(eventId: string, roundId: string, judgeId: string, dance: string): Promise<BackupResult | null> {
  try {
    const db = await openIdb();
    const result = await new Promise<BackupResult | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(idbKey(eventId, roundId, judgeId, dance));
      req.onsuccess = () => resolve((req.result as BackupResult) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearBackup(eventId: string, roundId: string, judgeId: string, dance: string): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(idbKey(eventId, roundId, judgeId, dance));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* abaikan */
  }
}

/** Daftar kategori yang boleh dinilai juri: array kosong/tidak ada = semua. */
export function judgeAllowedCategories(j: WithId<JudgeDoc> | null | undefined): string[] | null {
  if (!j) return null;
  const list = (j as WithId<JudgeDoc>).allowedCategories;
  if (!Array.isArray(list) || list.length === 0) return null;
  return list;
}
