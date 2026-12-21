/**
 * Aksi juri — Supabase v4.0 (pengganti Firebase).
 * Login DUA LANGKAH (spesifikasi V2 B.2 & G):
 *   1) cari event berdasarkan KODE LOMBA -> tampilkan daftar nomor juri (tombol),
 *   2) juri pilih nomor juri -> (PIN bila diaktifkan operator) -> MASUK.
 * Identitas sesi = Supabase Anonymous Auth + judge_sessions/{uid} + judge_slots
 * sehingga satu nomor juri hanya aktif pada satu perangkat (pengambilalihan aman).
 * Heartbeat, autosave draft (debounce di UI), cadangan IndexedDB, kirim suara (locked).
 */
import { sb, sbErrorText } from "./supabase";
import { BizError } from "./errors";
import type { User } from "@supabase/supabase-js";
import type { CategoryDoc, JudgeDoc, PanelDoc, WithId } from "./types";

function err(msg: string): never { throw new BizError(msg); }

function throwIfErr(e: { message?: string } | null) {
  if (e) throw new Error(sbErrorText(e));
}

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

/** Masuk anonim (harus diaktifkan di Supabase Auth). */
export async function ensureAnonAuth(): Promise<string> {
  const auth = sb().auth;
  const { data } = await auth.getUser();
  if (data.user) return data.user.id;
  const { error } = await auth.signInAnonymously();
  if (error) {
    if (/Anonymous sign-ins are disabled|anonymous/i.test(error.message)) {
      throw new Error("Anonymous sign-in belum aktif. Aktifkan di Dashboard Supabase → Authentication → Sign In / Up → Anonymous sign-ins: ON.");
    }
    throw new Error(error.message);
  }
  const { data: after } = await auth.getUser();
  if (!after?.user) throw new Error("Gagal masuk anonim — coba lagi");
  return after.user.id;
}

/** Listener sesi auth (pengganti onAuthStateChanged Firebase). */
export function onAuth(cb: (u: User | null) => void): () => void {
  const { data } = sb().auth.onAuthStateChange((_e, session) => cb(session?.user ?? null));
  return () => data.subscription.unsubscribe();
}

/**
 * LANGKAH 1 — cari event berdasarkan kode lomba.
 * Mengembalikan info event + daftar nomor juri yang dibuat operator (urut nomor).
 */
export async function lookupEventByCode(
  code: string
): Promise<{ eventId: string; eventName: string; pinRequired: boolean; judges: JudgePick[] }> {
  await ensureAnonAuth();
  const db = sb();
  const clean = code.trim().toUpperCase();
  if (!clean) err("Masukkan kode lomba terlebih dahulu");
  const { data: evRows, error: evErr } = await db.from("events").select("id, name, pin_required").eq("code", clean).limit(1);
  throwIfErr(evErr);
  const ev = (evRows?.[0] ?? null) as { id: string; name: string; pin_required: boolean } | null;
  if (!ev) throw new Error(`Kode lomba "${clean}" tidak ditemukan`);
  const { data: jRows, error: jErr } = await db.from("judges").select("id, ord, name, active").eq("event_id", ev.id).order("ord");
  throwIfErr(jErr);
  const judges: JudgePick[] = ((jRows ?? []) as { id: string; ord: number; name: string; active: boolean }[]).map((j) => ({
    id: j.id,
    order: j.ord,
    name: j.name,
    active: j.active !== false,
  }));
  return { eventId: ev.id, eventName: ev.name ?? clean, pinRequired: ev.pin_required === true, judges };
}

/**
 * LANGKAH 2 — masuk sebagai juri terpilih.
 * PIN dikosongkan bila event memakai mode tanpa PIN. Validasi + pembuatan sesi
 * + pengambilalihan slot dilakukan server lewat RPC judge_login.
 */
export async function loginJudge(input: { eventId: string; judgeId: string; judgeOrder: number; pin: string }): Promise<JudgeLoginResult> {
  await ensureAnonAuth();
  const { data, error } = await sb().rpc("judge_login", {
    p_event_id: input.eventId,
    p_judge_id: input.judgeId,
    p_pin: input.pin ?? "",
  });
  throwIfErr(error);
  const res = (data ?? {}) as { event_name?: string; judge_name?: string };
  return {
    eventId: input.eventId,
    eventName: res.event_name ?? "",
    judgeId: input.judgeId,
    judgeName: res.judge_name ?? `Juri ${input.judgeOrder}`,
  };
}

export async function heartbeat(eventId: string): Promise<void> {
  try {
    await sb().from("judge_sessions").update({ last_seen: new Date().toISOString() }).eq("event_id", eventId);
  } catch {
    // offline: akan terkirim saat kembali
  }
}

export async function endSession(eventId: string): Promise<void> {
  try { await sb().rpc("judge_logout"); } catch { /* abaikan */ }
  await sb().auth.signOut().catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Autosave draft + kirim suara
// ---------------------------------------------------------------------------

export interface DraftData {
  recall: string[];
  ranking: Record<string, number>;
  /** v4.1.0: No. dada ditandai RAGU (tidak ikut terkirim ke votes). */
  doubt?: string[];
}

export async function saveDraft(eventId: string, catId: string, roundId: string, judgeId: string, dance: string, data: DraftData): Promise<void> {
  const base = {
    event_id: eventId,
    category_id: catId,
    round_id: roundId,
    judge_id: judgeId,
    dance,
    recall: data.recall,
    ranking: data.ranking,
    updated_at: new Date().toISOString(),
  };
  // v4.1.0: doubt disimpan di server (kolom drafts.doubt). Bila kolom belum ada
  // (SQL migrasi belum dijalankan), ulangi TANPA doubt agar autosave tidak rusak.
  let { error } = await sb().from("drafts").upsert({ ...base, doubt: data.doubt ?? [] }, { onConflict: "round_id,judge_id,dance" });
  if (error && /doubt|PGRST204|schema cache/i.test(sbErrorText(error))) {
    ({ error } = await sb().from("drafts").upsert(base, { onConflict: "round_id,judge_id,dance" }));
  }
  throwIfErr(error);
}

export async function submitVote(eventId: string, catId: string, roundId: string, judgeId: string, dance: string, data: DraftData): Promise<void> {
  const { error } = await sb().from("votes").upsert(
    {
      event_id: eventId,
      category_id: catId,
      round_id: roundId,
      judge_id: judgeId,
      dance,
      recall: data.recall,
      ranking: data.ranking,
      submitted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      locked: true,
    },
    { onConflict: "round_id,judge_id,dance" }
  );
  throwIfErr(error);
}

// ---------------- IndexedDB backup (cadangan offline per perangkat) ----------------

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
    // IndexedDB tak tersedia - autosave Supabase tetap jalan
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

/** v4.1.0 Gate per kategori: kalau kategori punya panel, HANYA anggota panel
 *  yang boleh menilai (menimpa daftar per-juri). Tanpa panel: aturan lama. */
export function judgeCanJudgeCategory(
  judgeId: string,
  judge: WithId<JudgeDoc> | null | undefined,
  cat: WithId<CategoryDoc> | null | undefined,
  panels: WithId<PanelDoc>[]
): boolean {
  if (!cat) return true;
  if (cat.panelId) {
    const p = panels.find((x) => x.id === cat.panelId);
    return !!p && p.memberIds.includes(judgeId);
  }
  const list = judgeAllowedCategories(judge);
  return !list || list.includes(cat.id);
}

/** v4.1.0 Filter juri utk tampilan operator (Monitor/Rekap/Cetak): kalau kategori
 *  punya panel -> hanya anggota panel; kalau tidak -> null (tanpa filter). */
export function panelJudgeFilter(
  cat: WithId<CategoryDoc> | null | undefined,
  panels: WithId<PanelDoc>[]
): string[] | null {
  if (!cat?.panelId) return null;
  return panels.find((p) => p.id === cat.panelId)?.memberIds ?? [];
}
