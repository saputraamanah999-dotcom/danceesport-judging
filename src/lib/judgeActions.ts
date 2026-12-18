/**
 * Aksi juri: login (kode + nomor + PIN), heartbeat, autosave draft (debounce di UI),
 * cadangan IndexedDB untuk pemulihan, kirim suara (locked), akhiri sesi.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { signInAnonymously } from "firebase/auth";
import { getAuthClient, getDb } from "./firebase";

export interface JudgeLoginResult {
  eventId: string;
  eventName: string;
  judgeId: string;
  judgeName: string;
}

export async function loginJudge(input: { code: string; judgeNumber: number; pin: string }): Promise<JudgeLoginResult> {
  const db = getDb();
  const auth = getAuthClient();
  if (!auth.currentUser) {
    await signInAnonymously(auth);
  }
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Gagal masuk anonim - coba lagi");

  const code = input.code.trim().toUpperCase();
  const evSnap = await getDocs(query(collection(db, "events"), where("code", "==", code), limit(1)));
  if (evSnap.empty) throw new Error(`Kode lomba "${code}" tidak ditemukan`);
  const evDoc = evSnap.docs[0];
  const eventId = evDoc.id;

  const jSnap = await getDocs(query(collection(db, "events", eventId, "judges"), where("order", "==", input.judgeNumber), limit(1)));
  if (jSnap.empty) throw new Error(`Juri nomor ${input.judgeNumber} tidak ditemukan pada lomba ini`);
  const judgeDoc = jSnap.docs[0];
  const judgeData = judgeDoc.data() as { name?: string; active?: boolean };
  if (judgeData.active === false) throw new Error(`Juri nomor ${input.judgeNumber} sedang dinonaktifkan operator`);

  try {
    await setDoc(doc(db, "events", eventId, "judgeSessions", uid), {
      judgeId: judgeDoc.id,
      pin: input.pin.trim(),
      confirmed: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    throw new Error("PIN salah atau juri tidak aktif. Periksa PIN dari operator.");
  }

  // Tandai juri online saat login (heartbeat lanjutan hanya menyentuh sesi)
  updateDoc(doc(db, "events", eventId, "judges", judgeDoc.id), { online: true, lastSeen: serverTimestamp() }).catch(() => undefined);

  return {
    eventId,
    eventName: (evDoc.data() as { name?: string }).name ?? code,
    judgeId: judgeDoc.id,
    judgeName: judgeData.name ?? `Juri ${input.judgeNumber}`,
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
