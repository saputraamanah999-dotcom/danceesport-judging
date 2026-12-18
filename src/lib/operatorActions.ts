/**
 * Semua aksi operator (mutations Firestore kecil & spesifik).
 * Operasi banyak dokumen memakai writeBatch/runTransaction; eliminasi dijaga
 * transaksi yang MEMBACA ULANG semua suara di dalam transaksi.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { getDb } from "./firebase";
import { logAudit } from "./audit";
import { groupKeyFor, normalizeName } from "./normalize";
import { computeRecallResults, nextRoundType, suggestQuota } from "./scoring";
import { evaluateElimination, type TieResolution } from "./elimination";
import type { EventStatus, RoundType, WithId } from "./types";

const err = (msg: string): never => { throw new Error(msg); };

// ---------------------------------------------------------------------------
// Event
// ---------------------------------------------------------------------------

export async function createEvent(actor: string, name: string, code: string): Promise<string> {
  if (!name.trim()) err("Nama event wajib diisi");
  const cleanCode = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,24}$/.test(cleanCode)) {
    err("Kode lomba 3-24 karakter (huruf besar, angka, - atau _)");
  }
  const db = getDb();
  const dup = await getDocs(query(collection(db, "events"), where("code", "==", cleanCode), limit(1)));
  if (!dup.empty) err(`Kode lomba "${cleanCode}" sudah dipakai event lain`);
  const ref = doc(collection(db, "events"));
  await setDoc(ref, {
    name: name.trim(),
    code: cleanCode,
    status: "persiapan" as EventStatus,
    activeCategoryId: null,
    activeRoundId: null,
    pointsTable: [7, 5, 4, 3, 2, 1],
    createdAt: serverTimestamp(),
  });
  await logAudit(ref.id, { actor, action: "EVENT_BUAT", detail: `Event "${name}" (kode ${cleanCode}) dibuat` });
  return ref.id;
}

export async function updateEvent(actor: string, eventId: string, patch: { name?: string; status?: EventStatus; pointsTable?: number[] }) {
  await updateDoc(doc(getDb(), "events", eventId), patch);
  await logAudit(eventId, { actor, action: "EVENT_UBAH", detail: `Diubah: ${Object.keys(patch).join(", ")}`, after: patch });
}

export async function deleteEventFull(actor: string, eventId: string): Promise<void> {
  const db = getDb();
  const catIds = (await getDocs(collection(db, `events/${eventId}/categories`))).docs.map((d) => d.id);
  for (const cid of catIds) {
    const roundIds = (await getDocs(collection(db, `events/${eventId}/categories/${cid}/rounds`))).docs.map((d) => d.id);
    for (const rid of roundIds) {
      await deleteAllDocs(`events/${eventId}/categories/${cid}/rounds/${rid}/drafts`);
      await deleteAllDocs(`events/${eventId}/categories/${cid}/rounds/${rid}/votes`);
      await deleteDoc(doc(db, `events/${eventId}/categories/${cid}/rounds/${rid}`));
    }
    await deleteAllDocs(`events/${eventId}/categories/${cid}/participants`);
    await deleteDoc(doc(db, `events/${eventId}/categories/${cid}`));
  }
  await deleteAllDocs(`events/${eventId}/auditLogs`);
  await deleteAllDocs(`events/${eventId}/judgeSessions`);
  const judgeDocs = await getDocs(collection(db, `events/${eventId}/judges`));
  for (const d of judgeDocs.docs) await deleteDoc(d.ref);
  await deleteDoc(doc(db, `events/${eventId}/private/judgePins`)).catch(() => undefined);
  await deleteDoc(doc(db, `events/${eventId}/counters/main`)).catch(() => undefined);
  await deleteAllDocs(`events/${eventId}/published`);
  await deleteDoc(doc(db, `events/${eventId}`));
  await logAudit(eventId, { actor, action: "EVENT_HAPUS", detail: "Event dihapus lengkap" }).catch(() => undefined);
}

async function deleteAllDocs(path: string): Promise<void> {
  const db = getDb();
  for (;;) {
    const snap = await getDocs(query(collection(db, path), limit(300)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export async function setActiveRound(actor: string, eventId: string, catId: string | null, roundId: string | null) {
  await updateDoc(doc(getDb(), "events", eventId), { activeCategoryId: catId, activeRoundId: roundId });
  await logAudit(eventId, { actor, action: "AKTIF_UBAH", detail: `Kategori/ronde aktif diganti` });
}

// ---------------------------------------------------------------------------
// Juri
// ---------------------------------------------------------------------------

export async function addJudge(actor: string, eventId: string, name: string, pin: string, order: number): Promise<string> {
  if (!name.trim()) err("Nama juri wajib diisi");
  if (!/^\d{4,6}$/.test(pin)) err("PIN harus 4-6 angka");
  const db = getDb();
  const ref = doc(collection(db, "events", eventId, "judges"));
  await setDoc(ref, { name: name.trim(), order, active: true, createdAt: serverTimestamp(), lastSeen: null, online: false });
  await setDoc(doc(db, "events", eventId, "private", "judgePins"), { [ref.id]: pin }, { merge: true });
  await logAudit(eventId, { actor, action: "JURI_TAMBAH", detail: `Juri "${name}" (nomor ${order}) ditambahkan` });
  return ref.id;
}

export async function updateJudge(actor: string, eventId: string, judgeId: string, patch: { name?: string; active?: boolean; order?: number }) {
  await updateDoc(doc(getDb(), "events", eventId, "judges", judgeId), patch);
  await logAudit(eventId, { actor, action: "JURI_UBAH", detail: `Juri ${judgeId} diubah`, after: patch });
}

export async function setJudgePin(actor: string, eventId: string, judgeId: string, pin: string) {
  if (!/^\d{4,6}$/.test(pin)) err("PIN harus 4-6 angka");
  await setDoc(doc(getDb(), "events", eventId, "private", "judgePins"), { [judgeId]: pin }, { merge: true });
  await logAudit(eventId, { actor, action: "JURI_PIN", detail: `PIN juri ${judgeId} diganti` });
}

export async function deleteJudge(actor: string, eventId: string, judgeId: string, judgeName: string) {
  const db = getDb();
  await deleteDoc(doc(db, "events", eventId, "judges", judgeId));
  await setDoc(doc(db, "events", eventId, "private", "judgePins"), { [judgeId]: null }, { merge: true });
  await logAudit(eventId, { actor, action: "JURI_HAPUS", detail: `Juri "${judgeName}" dihapus (PIN dicabut)` });
}

export async function reorderDocs(
  actor: string,
  eventId: string,
  basePath: string[],
  list: WithId<{ order: number }>[],
  id: string,
  dir: -1 | 1,
  label: string
): Promise<void> {
  const sorted = [...list].sort((a, b) => a.order - b.order);
  const idx = sorted.findIndex((x) => x.id === id);
  const swapWith = sorted[idx + dir];
  if (idx < 0 || !swapWith) return;
  const db = getDb();
  const batch = writeBatch(db);
  batch.update(doc(db, [...basePath, id].join("/")), { order: swapWith.order });
  batch.update(doc(db, [...basePath, swapWith.id].join("/")), { order: sorted[idx].order });
  await batch.commit();
  await logAudit(eventId, { actor, action: "URUT_UBAH", detail: `Urutan ${label} digeser ${dir > 0 ? "turun" : "naik"}` });
}

export async function revokeSession(actor: string, eventId: string, uid: string, judgeId: string) {
  await deleteDoc(doc(getDb(), "events", eventId, "judgeSessions", uid));
  await logAudit(eventId, { actor, action: "SESI_CABUT", detail: `Sesi juri ${judgeId} (perangkat ${uid.slice(0, 6)}…) dicabut` });
}

export async function confirmSession(actor: string, eventId: string, uid: string, judgeId: string) {
  await updateDoc(doc(getDb(), "events", eventId, "judgeSessions", uid), { confirmed: true });
  await logAudit(eventId, { actor, action: "SESI_KONFIRMASI", detail: `Sesi juri ${judgeId} dikonfirmasi` });
}

// ---------------------------------------------------------------------------
// Kategori
// ---------------------------------------------------------------------------

export interface CreateCategoryResult {
  ok: boolean;
  id?: string;
  duplicateId?: string;
  duplicateName?: string;
}

/**
 * Buat kategori baru. Bila nama (setelah normalisasi) sudah ada, TIDAK langsung dibuat:
 * dikembalikan duplikat agar operator memilih gabungkan / buat terpisah.
 * mode 'separate' + duplicateKey: buat terpisah tetapi masuk grup hasil yang sama.
 */
export async function createCategory(
  actor: string,
  eventId: string,
  name: string,
  dances: string[],
  opts?: { duplicateKey?: string }
): Promise<CreateCategoryResult> {
  if (!name.trim()) err("Nama kategori wajib diisi");
  if (dances.length === 0) err("Pilih minimal satu dansa");
  if (dances.length > 5) err("Maksimal 5 dansa per kategori");
  const db = getDb();
  const normalized = normalizeName(name);
  const dup = await getDocs(query(collection(db, "events", eventId, "categories"), where("normalizedName", "==", normalized), limit(1)));
  if (!dup.empty && !opts?.duplicateKey) {
    return { ok: false, duplicateId: dup.docs[0].id, duplicateName: dup.docs[0].data().name as string };
  }
  const nextOrder = await runTransaction(db, async (tx) => {
    const counterRef = doc(db, "events", eventId, "counters", "main");
    const snap = await tx.get(counterRef);
    const next = (snap.exists() ? (snap.data().nextCategoryOrder ?? 1) : 1) as number;
    tx.set(counterRef, { nextCategoryOrder: next + 1 }, { merge: true });
    return next;
  });
  const ref = doc(collection(db, "events", eventId, "categories"));
  await setDoc(ref, {
    name: name.trim(),
    normalizedName: normalized,
    groupKey: opts?.duplicateKey ?? normalized,
    order: nextOrder,
    dances,
    createdAt: serverTimestamp(),
  });
  await logAudit(eventId, { actor, action: "KATEGORI_TAMBAH", detail: `Kategori "${name}" (#${nextOrder}, dansa: ${dances.join(", ")})` });
  return { ok: true, id: ref.id };
}

export async function updateCategory(actor: string, eventId: string, catId: string, patch: { name?: string; dances?: string[]; groupKey?: string }) {
  const full: Record<string, unknown> = { ...patch };
  if (patch.name) {
    full.name = patch.name.trim();
    full.normalizedName = normalizeName(patch.name);
  }
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId), full);
  await logAudit(eventId, { actor, action: "KATEGORI_UBAH", detail: `Kategori ${catId} diubah`, after: patch });
}

export async function deleteCategory(actor: string, eventId: string, catId: string, catName: string) {
  const db = getDb();
  const rounds = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds"));
  for (const r of rounds.docs) {
    const votes = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", r.id, "votes"), limit(1)));
    if (!votes.empty) err(`Kategori "${catName}" sudah memiliki suara dan tidak bisa dihapus`);
    const drafts = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", r.id, "drafts"), limit(1)));
    if (!drafts.empty) err(`Kategori "${catName}" masih punya draft juri - hapus ronde/draft dulu`);
  }
  for (const r of rounds.docs) await deleteDoc(r.ref);
  const parts = await getDocs(collection(db, "events", eventId, "categories", catId, "participants"));
  const batch = writeBatch(db);
  parts.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, "events", eventId, "categories", catId));
  await batch.commit();
  await logAudit(eventId, { actor, action: "KATEGORI_HAPUS", detail: `Kategori "${catName}" dihapus` });
}

/** Gabungkan kategori terpilih jadi SATU grup hasil (groupKey sama, manual). */
export async function mergeCategories(actor: string, eventId: string, catIds: string[], label: string) {
  if (catIds.length < 2) err("Pilih minimal 2 kategori untuk digabungkan");
  const groupKey = `manual-${Date.now()}`;
  const db = getDb();
  const batch = writeBatch(db);
  catIds.forEach((id) => batch.update(doc(db, "events", eventId, "categories", id), { groupKey }));
  await batch.commit();
  await logAudit(eventId, { actor, action: "KATEGORI_GABUNG", detail: `${catIds.length} kategori digabungkan: ${label}` });
  return groupKey;
}

/** Urai gabungan: kembalikan groupKey kategori ke nama ternormalisasinya. */
export async function unmergeCategory(actor: string, eventId: string, catId: string, catName: string) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId), { groupKey: groupKeyFor(catName) });
  await logAudit(eventId, { actor, action: "KATEGORI_URAI", detail: `Gabungan kategori "${catName}" diurai` });
}

// ---------------------------------------------------------------------------
// Peserta
// ---------------------------------------------------------------------------

const BIB_RE = /^[A-Za-z0-9_-]{1,16}$/;

export async function addParticipant(actor: string, eventId: string, catId: string, bib: string, name: string) {
  const cleanBib = bib.trim();
  if (!BIB_RE.test(cleanBib)) err("No. dada hanya boleh huruf/angka/-/_ (maks 16)");
  if (!name.trim()) err("Nama peserta wajib diisi");
  const db = getDb();
  const ref = doc(db, "events", eventId, "categories", catId, "participants", cleanBib);
  const existing = await getDoc(ref);
  if (existing.exists()) err(`No. dada ${cleanBib} sudah terpakai`);
  const order = await runTransaction(db, async (tx) => {
    const counterRef = doc(db, "events", eventId, "counters", "main");
    const snap = await tx.get(counterRef);
    const next = (snap.exists() ? (snap.data().nextParticipantOrder ?? 1) : 1) as number;
    tx.set(counterRef, { nextParticipantOrder: next + 1 }, { merge: true });
    return next;
  });
  await setDoc(ref, { bib: cleanBib, name: name.trim(), order, status: "active", eliminatedInRoundId: null, createdAt: serverTimestamp() });
  await logAudit(eventId, { actor, action: "PESERTA_TAMBAH", detail: `No. ${cleanBib} - ${name.trim()}` });
}

export function parseBulkParticipants(text: string): { bib: string; name: string }[] {
  const out: { bib: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/[,;\t]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const [bib, name] = parts;
    if (!BIB_RE.test(bib)) continue;
    if (seen.has(bib)) continue;
    seen.add(bib);
    out.push({ bib, name });
  }
  return out;
}

/** Impor massal dari tempelan Excel/CSV ("no dada, nama"). Sekali transaksi. */
export async function bulkImportParticipants(actor: string, eventId: string, catId: string, rows: { bib: string; name: string }[]): Promise<{ added: string[]; skipped: string[] }> {
  const db = getDb();
  const added: string[] = [];
  const skipped: string[] = [];
  await runTransaction(db, async (tx) => {
    const counterRef = doc(db, "events", eventId, "counters", "main");
    const counterSnap = await tx.get(counterRef);
    let nextOrder = (counterSnap.exists() ? (counterSnap.data().nextParticipantOrder ?? 1) : 1) as number;
    const existingChecks = await Promise.all(rows.map((r) => tx.get(doc(db, "events", eventId, "categories", catId, "participants", r.bib))));
    rows.forEach((row, i) => {
      if (existingChecks[i].exists()) {
        skipped.push(row.bib);
        return;
      }
      tx.set(doc(db, "events", eventId, "categories", catId, "participants", row.bib), {
        bib: row.bib,
        name: row.name,
        order: nextOrder,
        status: "active",
        eliminatedInRoundId: null,
        createdAt: serverTimestamp(),
      });
      added.push(row.bib);
      nextOrder += 1;
    });
    if (added.length > 0) tx.set(counterRef, { nextParticipantOrder: nextOrder }, { merge: true });
  });
  await logAudit(eventId, {
    actor,
    action: "PESERTA_IMPOR",
    detail: `Impor massal: ${added.length} ditambah, ${skipped.length} dilewati (no dada duplikat)`,
  });
  return { added, skipped };
}

export async function updateParticipant(actor: string, eventId: string, catId: string, bib: string, patch: { name?: string }) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "participants", bib), patch);
  await logAudit(eventId, { actor, action: "PESERTA_UBAH", detail: `No. ${bib} diubah`, after: patch });
}

/** Hapus peserta HANYA jika kategori belum punya suara sama sekali. */
export async function deleteParticipant(actor: string, eventId: string, catId: string, bib: string) {
  const db = getDb();
  const rounds = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds"));
  for (const r of rounds.docs) {
    const votes = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", r.id, "votes"), limit(1)));
    if (!votes.empty) {
      err(`No. dada ${bib} tidak bisa dihapus: kategori ini sudah memiliki suara juri. Gunakan eliminasi untuk menggugurkan peserta.`);
    }
  }
  await deleteDoc(doc(db, "events", eventId, "categories", catId, "participants", bib));
  await logAudit(eventId, { actor, action: "PESERTA_HAPUS", detail: `No. ${bib} dihapus (belum ada suara)` });
}

// ---------------------------------------------------------------------------
// Ronde
// ---------------------------------------------------------------------------

export async function createRound(actor: string, eventId: string, catId: string, type: RoundType, quota: number, activeCount: number): Promise<string> {
  const db = getDb();
  const existing = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds"));
  const index = existing.size + 1;
  const q = quota > 0 ? quota : suggestQuota(type, activeCount);
  const ref = doc(collection(db, "events", eventId, "categories", catId, "rounds"));
  await setDoc(ref, {
    type,
    index,
    quota: q,
    status: "pending",
    advancedBibs: [],
    eliminatedBibs: [],
    version: 0,
    createdAt: serverTimestamp(),
  });
  await logAudit(eventId, { actor, action: "RONDE_BUAT", detail: `Ronde ${index} (${type}), kuota ${q}` });
  return ref.id;
}

export async function updateRound(actor: string, eventId: string, catId: string, roundId: string, patch: { quota?: number }) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "rounds", roundId), patch);
  await logAudit(eventId, { actor, action: "RONDE_UBAH", detail: `Ronde diubah`, after: patch });
}

export async function setRoundStatus(actor: string, eventId: string, catId: string, roundId: string, status: "pending" | "open" | "closed", roundLabel: string) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "rounds", roundId), { status });
  if (status === "open") {
    await updateDoc(doc(getDb(), "events", eventId), { activeCategoryId: catId, activeRoundId: roundId });
  }
  await logAudit(eventId, { actor, action: "RONDE_STATUS", detail: `Ronde ${roundLabel} -> ${status.toUpperCase()}` });
}

export async function deleteRound(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string) {
  const db = getDb();
  const votes = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", roundId, "votes"), limit(1)));
  if (!votes.empty) err("Ronde sudah berisi suara - tidak bisa dihapus");
  const drafts = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", roundId, "drafts"), limit(1)));
  if (!drafts.empty) err("Ronde masih punya draft juri - tidak bisa dihapus");
  await deleteDoc(doc(db, "events", eventId, "categories", catId, "rounds", roundId));
  await logAudit(eventId, { actor, action: "RONDE_HAPUS", detail: `Ronde ${roundLabel} dihapus` });
}

// ---------------------------------------------------------------------------
// Kunci / buka kunci / reset / edit skor
// ---------------------------------------------------------------------------

export async function unlockVote(actor: string, eventId: string, catId: string, roundId: string, voteId: string, judgeId: string, dance: string) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "rounds", roundId, "votes", voteId), { locked: false });
  await logAudit(eventId, { actor, action: "VOTE_BUKA", detail: `Kiriman juri ${judgeId} dansa ${dance} dibuka kuncinya` });
}

export async function lockAllVotes(actor: string, eventId: string, catId: string, roundId: string, voteIds: string[]) {
  const db = getDb();
  const batch = writeBatch(db);
  voteIds.forEach((id) => batch.update(doc(db, "events", eventId, "categories", catId, "rounds", roundId, "votes", id), { locked: true }));
  await batch.commit();
  await logAudit(eventId, { actor, action: "VOTE_KUNCI", detail: `${voteIds.length} kiriman dikunci ulang` });
}

export async function resetJudgeVotes(
  actor: string,
  eventId: string,
  catId: string,
  roundId: string,
  judgeId: string,
  judgeName: string,
  dances: string[]
) {
  const db = getDb();
  const batch = writeBatch(db);
  for (const d of dances) {
    batch.delete(doc(db, "events", eventId, "categories", catId, "rounds", roundId, "votes", `${judgeId}_${d}`));
    batch.delete(doc(db, "events", eventId, "categories", catId, "rounds", roundId, "drafts", `${judgeId}_${d}`));
  }
  await batch.commit();
  await logAudit(eventId, { actor, action: "VOTE_RESET", detail: `Suara juri "${judgeName}" direset (semua dansa)` });
}

export async function editJudgeVote(
  actor: string,
  eventId: string,
  catId: string,
  roundId: string,
  voteId: string,
  judgeId: string,
  dance: string,
  patch: { recall?: string[]; ranking?: Record<string, number> },
  reason: string
) {
  if (!reason.trim()) err("Alasan edit wajib diisi (tercatat di audit)");
  const db = getDb();
  const ref = doc(db, "events", eventId, "categories", catId, "rounds", roundId, "votes", voteId);
  const before = (await getDoc(ref)).data();
  await updateDoc(ref, { ...patch, locked: true });
  await logAudit(eventId, {
    actor,
    action: "SKOR_EDIT",
    detail: `Skor juri ${judgeId} dansa ${dance} diedit. Alasan: ${reason.trim()}`,
    before,
    after: { ...before, ...patch, locked: true },
  });
}

// ---------------------------------------------------------------------------
// ELIMINASI AMAN (transaksi 3 lapis: UI + transaksi + rules)
// ---------------------------------------------------------------------------

export interface EliminationContextData {
  dances: string[];
  judges: { id: string; name: string; active: boolean }[];
  participants: { bib: string; name: string; status: "active" | "eliminated" }[];
  votes: { judgeId: string; dance: string; recall?: string[]; ranking?: Record<string, number> }[];
  round: { id: string; type: RoundType; status: string; quota: number; index: number };
}

/**
 * Eksekusi eliminasi dalam SATU transaksi: membaca ulang ronde, peserta, dan
 * SEMUA suara (id dokumen deterministik {judgeId}_{dance}) di dalam transaksi,
 * menolak bila syarat tidak terpenuhi, lalu menulis status peserta, ronde,
 * ronde berikutnya, dan audit log sekaligus.
 */
export async function performElimination(
  actor: string,
  eventId: string,
  catId: string,
  data: EliminationContextData,
  resolution: TieResolution,
  manualAdvancing?: string[]
): Promise<{ advanced: string[]; eliminated: string[]; nextRoundId: string | null }> {
  const db = getDb();
  const roundRef = doc(db, "events", eventId, "categories", catId, "rounds", data.round.id);

  return runTransaction(db, async (tx) => {
    const roundSnap = await tx.get(roundRef);
    if (!roundSnap.exists()) err("Ronde tidak ditemukan");
    const round = roundSnap.data() as { type: RoundType; index: number; quota: number; status: string; version: number };
    if (round.status !== "closed") err(`Ronde belum ditutup (status: ${round.status})`);

    // Baca ulang SEMUA suara di dalam transaksi (id deterministik)
    const voteRefs = data.judges.flatMap((j) =>
      data.dances.map((d) => doc(db, "events", eventId, "categories", catId, "rounds", data.round.id, "votes", `${j.id}_${d}`))
    );
    const voteSnaps = await Promise.all(voteRefs.map((r) => tx.get(r)));
    const votes = voteSnaps
      .filter((s) => s.exists())
      .map((s) => s.data() as { judgeId: string; dance: string; recall?: string[]; ranking?: Record<string, number> });

    const partRefs = data.participants.map((p) => doc(db, "events", eventId, "categories", catId, "participants", p.bib));
    const partSnaps = await Promise.all(partRefs.map((r) => tx.get(r)));
    const participants = data.participants.map((p, i) => ({
      bib: p.bib,
      name: (partSnaps[i].exists() ? (partSnaps[i].data() as { name?: string }).name ?? p.name : p.name),
      status: (partSnaps[i].exists() ? (partSnaps[i].data() as { status?: string }).status ?? "active" : "active") as "active" | "eliminated",
    }));

    const activeJudges = data.judges.filter((j) => j.active);
    const result = evaluateElimination({
      round: { ...data.round, status: round.status as "closed" },
      dances: data.dances,
      judges: activeJudges,
      participants,
      votes,
      resolution,
      manualAdvancing,
    });
    if (!result.canProceed) {
      const failed = result.checks.filter((c) => !c.ok).map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ""}`);
      err(`Eliminasi ditolak: ${failed.join("; ")}`);
    }
    const advanced = result.advancingPreview ?? [];
    const eliminated = result.eliminatingPreview ?? [];

    // Tulis: peserta gugur -> status eliminated (TIDAK dihapus)
    for (const p of participants) {
      if (eliminated.includes(p.bib) && p.status === "active") {
        tx.update(partRefs[participants.indexOf(p)], {
          status: "eliminated",
          eliminatedInRoundId: data.round.id,
          eliminatedAt: serverTimestamp(),
        });
      }
    }
    // Ronde sekarang -> finalized
    tx.update(roundRef, {
      status: "finalized",
      advancedBibs: advanced,
      eliminatedBibs: eliminated,
      version: increment(1),
    });

    // Ronde berikutnya (kecuali setelah Final)
    let nextRoundId: string | null = null;
    const nextType = nextRoundType(round.type);
    if (nextType) {
      nextRoundId = doc(collection(db, "events", eventId, "categories", catId, "rounds")).id;
      tx.set(doc(db, "events", eventId, "categories", catId, "rounds", nextRoundId), {
        type: nextType,
        index: round.index + 1,
        quota: suggestQuota(nextType, advanced.length),
        status: "pending",
        advancedBibs: [],
        eliminatedBibs: [],
        version: 0,
        createdAt: serverTimestamp(),
      });
      tx.update(doc(db, "events", eventId), { activeCategoryId: catId, activeRoundId: nextRoundId });
    } else {
      tx.update(doc(db, "events", eventId), { activeCategoryId: catId, activeRoundId: null });
    }

    tx.set(doc(collection(db, "events", eventId, "auditLogs")), {
      actor,
      action: "ELIMINASI",
      detail: `Ronde ${round.index} (${round.type}): ${advanced.length} lolos, ${eliminated.length} gugur. Lolos: ${advanced.join(", ") || "-"}; Gugur: ${eliminated.join(", ") || "-"}`,
      before: { status: round.status },
      after: { status: "finalized", advanced, eliminated },
      createdAt: serverTimestamp(),
    });

    return { advanced, eliminated, nextRoundId };
  });
}

/** Rollback eliminasi oleh operator (dengan audit). */
export async function rollbackElimination(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string): Promise<void> {
  const db = getDb();
  const roundRef = doc(db, "events", eventId, "categories", catId, "rounds", roundId);
  const roundSnap = await getDoc(roundRef);
  if (!roundSnap.exists()) err("Ronde tidak ditemukan");
  const round = roundSnap.data() as { eliminatedBibs?: string[]; status?: string; index?: number };
  if (round.status !== "finalized") err("Rollback hanya untuk ronde yang sudah final");

  // Ronde berikutnya harus benar-benar kosong
  const nextRounds = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds"), where("index", "==", (round.index ?? 0) + 1)));
  for (const nr of nextRounds.docs) {
    const votes = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", nr.id, "votes"), limit(1)));
    if (!votes.empty) err(`Ronde berikutnya sudah berisi suara - rollback ditolak`);
    const drafts = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", nr.id, "drafts"), limit(1)));
    if (!drafts.empty) err(`Ronde berikutnya sudah berisi draft juri - rollback ditolak`);
    await deleteDoc(nr.ref);
  }

  const batch = writeBatch(db);
  for (const bib of round.eliminatedBibs ?? []) {
    batch.update(doc(db, "events", eventId, "categories", catId, "participants", bib), {
      status: "active",
      eliminatedInRoundId: null,
    });
  }
  batch.update(roundRef, { status: "closed", advancedBibs: [], eliminatedBibs: [], version: increment(1) });
  batch.update(doc(db, "events", eventId), { activeCategoryId: catId, activeRoundId: roundId });
  await batch.commit();
  await logAudit(eventId, { actor, action: "ELIMINASI_ROLLBACK", detail: `Rollback eliminasi ronde ${roundLabel}` });
}

// ---------------------------------------------------------------------------
// Publikasi hasil
// ---------------------------------------------------------------------------

export async function publishResults(
  actor: string,
  eventId: string,
  payload: {
    eventName: string;
    categoryId: string;
    categoryName: string;
    groupKey: string | null;
    roundId: string;
    roundType: RoundType;
    rows: { place: number | null; bib: string; name: string; value: number; points?: number; tied?: boolean }[];
  }
) {
  const db = getDb();
  const id = `${payload.categoryId}__${payload.roundId}`;
  await setDoc(doc(db, "events", eventId, "published", id), { ...payload, publishedAt: serverTimestamp() });
  await logAudit(eventId, { actor, action: "PUBLIKASI", detail: `Hasil "${payload.categoryName}" (${payload.roundType}) dipublikasikan ke layar publik` });
}

export async function unpublishResults(actor: string, eventId: string, pubId: string, label: string) {
  await deleteDoc(doc(getDb(), "events", eventId, "published", pubId));
  await logAudit(eventId, { actor, action: "PUBLIKASI_BATAL", detail: `Publikasi "${label}" dicabut` });
}

// ---------------------------------------------------------------------------
// Pengaturan (operator tambahan, password)
// ---------------------------------------------------------------------------

export async function setOperatorActive(actor: string, eventId: string | null, uid: string, active: boolean) {
  await updateDoc(doc(getDb(), "admins", uid), { active });
  if (eventId) {
    await logAudit(eventId, { actor, action: "OPERATOR_UBAH", detail: `Operator ${uid} ${active ? "diaktifkan" : "dinonaktifkan"}` });
  }
}

// ---------------------------------------------------------------------------
// Debug & perbaikan (tab Debug)
// ---------------------------------------------------------------------------

/** Perbaiki counter urutan bila nilai tergeser (mis. import gagal di tengah). */
export async function repairCounters(actor: string, eventId: string): Promise<{ nextCategoryOrder: number; nextParticipantOrder: number }> {
  const db = getDb();
  const cats = await getDocs(collection(db, "events", eventId, "categories"));
  const maxCat = cats.docs.reduce((m, d) => Math.max(m, Number(d.data().order ?? 0)), 0);
  const partSnaps = await Promise.all(
    cats.docs.map((c) => getDocs(collection(db, "events", eventId, "categories", c.id, "participants")))
  );
  const maxPart = partSnaps.reduce((m, snap) => Math.max(m, ...snap.docs.map((d) => Number(d.data().order ?? 0))), 0);
  const next = {
    nextCategoryOrder: maxCat + 1,
    nextParticipantOrder: maxPart + 1,
  };
  const counterSnap = await getDoc(doc(db, "events", eventId, "counters", "main"));
  const current = counterSnap.exists() ? (counterSnap.data() as { nextCategoryOrder?: number; nextParticipantOrder?: number }) : {};
  if ((current.nextCategoryOrder ?? 1) === next.nextCategoryOrder && (current.nextParticipantOrder ?? 1) === next.nextParticipantOrder) {
    err("Counter sudah benar - tidak ada yang perlu diperbaiki");
  }
  await setDoc(doc(db, "events", eventId, "counters", "main"), next, { merge: true });
  await logAudit(eventId, {
    actor,
    action: "DEBUG_COUNTER",
    detail: `Counter diperbaiki: kategori ${current.nextCategoryOrder ?? 1}->${next.nextCategoryOrder}, peserta ${current.nextParticipantOrder ?? 1}->${next.nextParticipantOrder}`,
    before: current,
    after: next,
  });
  return next;
}
