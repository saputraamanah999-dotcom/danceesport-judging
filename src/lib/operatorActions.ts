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
import { DEFAULT_DANCES, isValidCustomDanceCode, DANCE_CODES } from "./dances";
import type { EventStatus, RoundType, WithId } from "./types";

const err = (msg: string): never => { throw new Error(msg); };

// ---------------------------------------------------------------------------
// Event
// ---------------------------------------------------------------------------

export async function createEvent(
  actor: string,
  name: string,
  code: string,
  info?: { date?: string; location?: string; description?: string; pinRequired?: boolean }
): Promise<string> {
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
    date: info?.date?.trim() ?? "",
    location: info?.location?.trim() ?? "",
    description: info?.description?.trim() ?? "",
    pinRequired: info?.pinRequired === true,
    createdAt: serverTimestamp(),
  });
  // Master dance default per event (bisa diatur operator di tab Kategori)
  const batch = writeBatch(db);
  DEFAULT_DANCES.forEach((d, i) => {
    batch.set(doc(db, "events", ref.id, "dances", d.code), { code: d.code, name: d.name, active: true, order: i + 1 });
  });
  await batch.commit();
  await logAudit(ref.id, { actor, action: "EVENT_BUAT", detail: `Event "${name}" (kode ${cleanCode}) dibuat` });
  return ref.id;
}

export async function updateEvent(
  actor: string,
  eventId: string,
  patch: {
    name?: string;
    status?: EventStatus;
    pointsTable?: number[];
    date?: string;
    location?: string;
    description?: string;
    pinRequired?: boolean;
  }
) {
  await updateDoc(doc(getDb(), "events", eventId), patch);
  await logAudit(eventId, { actor, action: "EVENT_UBAH", detail: `Diubah: ${Object.keys(patch).join(", ")}`, after: patch });
}

/**
 * V3.3 — Saklar otomatisasi ronde (kartu "Otomatisasi Ronde" di tab Ronde & Eliminasi):
 * gugur otomatis, lanjutkan otomatis, dan resolusi seri untuk mode otomatis.
 */
export async function setEventAutomation(
  actor: string,
  eventId: string,
  patch: { autoEliminate?: boolean; autoAdvance?: boolean; autoTieResolution?: "all" | "eliminate" }
) {
  await updateDoc(doc(getDb(), "events", eventId), patch);
  const label: string[] = [];
  if (patch.autoEliminate !== undefined) label.push(`Gugur otomatis ${patch.autoEliminate ? "AKTIF" : "MATI"}`);
  if (patch.autoAdvance !== undefined) label.push(`Lanjutkan otomatis ${patch.autoAdvance ? "AKTIF" : "MATI"}`);
  if (patch.autoTieResolution !== undefined) label.push(`Resolusi seri: ${patch.autoTieResolution === "all" ? "loloskan semua" : "gugurkan semua"}`);
  await logAudit(eventId, { actor, action: "OTOMATISASI_UBAH", detail: label.join(" · "), after: patch });
}

/** Ganti kode lomba (dipakai juri untuk login) dengan validasi keunikan. */
export async function updateEventCode(actor: string, eventId: string, code: string): Promise<void> {
  const cleanCode = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,24}$/.test(cleanCode)) err("Kode lomba 3-24 karakter (huruf besar, angka, - atau _)");
  const db = getDb();
  const dup = await getDocs(query(collection(db, "events"), where("code", "==", cleanCode), limit(1)));
  if (!dup.empty && dup.docs[0].id !== eventId) err(`Kode lomba "${cleanCode}" sudah dipakai event lain`);
  await updateDoc(doc(db, "events", eventId), { code: cleanCode });
  await logAudit(eventId, { actor, action: "EVENT_UBAH", detail: `Kode lomba diganti menjadi ${cleanCode}` });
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
    await deleteAllDocs(`events/${eventId}/categories/${cid}/participantsTrash`);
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

/**
 * GO-LIVE 1 KLIK (V3.1): buka ronde + set kategori/ronde aktif + konfirmasi SEMUA sesi juri
 * dalam SATU batch — semua tablet juri berubah dalam <1 detik lewat onSnapshot,
 * tanpa perlu konfirmasi per perangkat dan tanpa refresh.
 */
export async function openRoundLive(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string) {
  const db = getDb();
  const batch = writeBatch(db);
  batch.update(doc(db, "events", eventId), { activeCategoryId: catId, activeRoundId: roundId });
  batch.update(doc(db, "events", eventId, "categories", catId, "rounds", roundId), {
    status: "open",
    openedAt: serverTimestamp(),
    openedBy: actor,
  });
  const sessions = await getDocs(collection(db, "events", eventId, "judgeSessions"));
  let confirmed = 0;
  sessions.forEach((s) => {
    if ((s.data() as { confirmed?: boolean }).confirmed !== true) {
      batch.update(s.ref, { confirmed: true });
      confirmed++;
    }
  });
  await batch.commit();
  await logAudit(eventId, {
    actor,
    action: "RONDE_BUKA",
    detail: `Ronde ${roundLabel} GO-LIVE 1 klik${confirmed > 0 ? ` — ${confirmed} sesi juri ikut dikonfirmasi` : ""}`,
  });
}

/**
 * Aktifkan kategori dari kartu (tab Kategori): pilih ronde target otomatis —
 * ronde aktif bila milik kategori ini, kalau tidak ada ronde pertama kategori —
 * lalu go-live via openRoundLive. Kategori tanpa ronde tetap sekadar "aktif".
 */
export async function activateCategoryLive(actor: string, eventId: string, catId: string, catName: string) {
  const db = getDb();
  const evSnap = await getDoc(doc(db, "events", eventId));
  const ev = (evSnap.data() ?? {}) as { activeCategoryId?: string | null; activeRoundId?: string | null };
  let roundId: string | null = null;
  let roundLabel = "";
  if (ev.activeCategoryId === catId && ev.activeRoundId) {
    const rSnap = await getDoc(doc(db, "events", eventId, "categories", catId, "rounds", ev.activeRoundId));
    if (rSnap.exists()) {
      const r = rSnap.data() as { index: number; type: string };
      roundId = rSnap.id;
      roundLabel = `${r.index} ${r.type}`;
    }
  }
  if (!roundId) {
    const rs = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds"), orderBy("index"), limit(1)));
    if (!rs.empty) {
      const r = rs.docs[0].data() as { index: number; type: string };
      roundId = rs.docs[0].id;
      roundLabel = `${r.index} ${r.type}`;
    }
  }
  if (roundId) {
    await openRoundLive(actor, eventId, catId, roundId, roundLabel);
  } else {
    await setActiveRound(actor, eventId, catId, null);
    await logAudit(eventId, { actor, action: "AKTIF_UBAH", detail: `Kategori ${catName} aktif — belum punya ronde, buat ronde dulu agar juri bisa menilai` });
  }
}

// ---------------------------------------------------------------------------
// Juri
// ---------------------------------------------------------------------------

export async function addJudge(actor: string, eventId: string, name: string, pin: string, order: number, allowedCategories?: string[]): Promise<string> {
  if (!name.trim()) err("Nama juri wajib diisi");
  const cleanPin = pin.trim();
  // PIN opsional (spesifikasi V2 B.2): bila diisi wajib 4-6 angka; kosong = tanpa PIN
  // (berlaku ketika event memakai mode "tanpa PIN").
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) err("PIN harus 4-6 angka (atau dikosongkan bila mode tanpa PIN)");
  const db = getDb();
  const ref = doc(collection(db, "events", eventId, "judges"));
  await setDoc(ref, {
    name: name.trim(),
    order,
    active: true,
    ...(allowedCategories && allowedCategories.length > 0 ? { allowedCategories } : {}),
    createdAt: serverTimestamp(),
    lastSeen: null,
    online: false,
  });
  if (cleanPin) {
    await setDoc(doc(db, "events", eventId, "private", "judgePins"), { [ref.id]: cleanPin }, { merge: true });
  }
  await logAudit(eventId, { actor, action: "JURI_TAMBAH", detail: `Juri "${name}" (nomor ${order}${cleanPin ? ", PIN diatur" : ", tanpa PIN"}) ditambahkan` });
  return ref.id;
}

/** Buat cepat N juri sekaligus: "Juri 1..N" + satu PIN bersama (opsional). Spesifikasi V2 B.2. */
export async function quickAddJudges(actor: string, eventId: string, count: number, sharedPin: string, startOrder: number): Promise<string[]> {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n < 1 || n > 40) err("Jumlah juri 1-40");
  const cleanPin = sharedPin.trim();
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) err("PIN harus 4-6 angka (atau dikosongkan bila mode tanpa PIN)");
  const db = getDb();
  const ids: string[] = [];
  const judges: { id: string; name: string }[] = [];
  const batch = writeBatch(db);
  for (let i = 0; i < n; i++) {
    const ref = doc(collection(db, "events", eventId, "judges"));
    const name = `Juri ${startOrder + i}`;
    batch.set(ref, { name, order: startOrder + i, active: true, createdAt: serverTimestamp(), lastSeen: null, online: false });
    ids.push(ref.id);
    judges.push({ id: ref.id, name });
  }
  if (cleanPin) {
    const pinMap = Object.fromEntries(judges.map((j) => [j.id, cleanPin]));
    batch.set(doc(db, "events", eventId, "private", "judgePins"), pinMap, { merge: true });
  }
  await batch.commit();
  await logAudit(eventId, { actor, action: "JURI_TAMBAH", detail: `${n} juri dibuat cepat (nomor ${startOrder}-${startOrder + n - 1}${cleanPin ? ", PIN bersama" : ", tanpa PIN"})` });
  return ids;
}

export async function updateJudge(actor: string, eventId: string, judgeId: string, patch: { name?: string; active?: boolean; order?: number; allowedCategories?: string[] }) {
  // array kosong = boleh semua kategori (rules: empty list -> allowedAll); tetap ditulis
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

/**
 * Murni (tanpa Firestore): susun ulang daftar sehingga `id` menempati
 * `targetIndex` pada susunan akhir. Dipakai geser-drag & "pindah ke posisi".
 */
export function computeNewOrder(list: WithId<{ order: number }>[], id: string, targetIndex: number): WithId<{ order: number }>[] {
  const sorted = [...list].sort((a, b) => a.order - b.order);
  const from = sorted.findIndex((x) => x.id === id);
  if (from < 0) return sorted;
  const t = Math.max(0, Math.min(sorted.length - 1, targetIndex));
  if (t === from) return sorted;
  const next = [...sorted];
  const [moved] = next.splice(from, 1);
  next.splice(t, 0, moved);
  return next;
}

/** Pindahkan dokumen ke posisi target (semua `order` yang berubah ditulis dalam satu batch). */
export async function moveDocTo(
  actor: string,
  eventId: string,
  basePath: string[],
  list: WithId<{ order: number }>[],
  id: string,
  targetIndex: number,
  label: string
): Promise<void> {
  const sorted = [...list].sort((a, b) => a.order - b.order);
  const next = computeNewOrder(sorted, id, targetIndex);
  if (next === sorted) return;
  const db = getDb();
  const batch = writeBatch(db);
  let changes = 0;
  next.forEach((x, i) => {
    if (x.order !== i) {
      batch.update(doc(db, [...basePath, x.id].join("/")), { order: i });
      changes++;
    }
  });
  if (changes === 0) return;
  await batch.commit();
  const finalPos = next.findIndex((x) => x.id === id) + 1;
  await logAudit(eventId, { actor, action: "URUT_UBAH", detail: `${label} dipindah ke posisi ${finalPos}/${next.length}` });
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
  opts?: { duplicateKey?: string; sourceLines?: number[] }
): Promise<CreateCategoryResult> {
  if (!name.trim()) err("Nama kategori wajib diisi");
  if (dances.length === 0) err("Pilih minimal satu dance");
  if (dances.length > 10) err("Maksimal 10 dance per kategori");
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
    active: true,
    ...(opts?.sourceLines && opts.sourceLines.length > 0 ? { sourceLines: opts.sourceLines } : {}),
    createdAt: serverTimestamp(),
  });
  await logAudit(eventId, { actor, action: "KATEGORI_TAMBAH", detail: `Kategori "${name}" (#${nextOrder}, dance: ${dances.join(", ")})` });
  return { ok: true, id: ref.id };
}

/** Aktifkan / nonaktifkan kategori (nonaktif = tidak muncul di tablet juri & pemilihan ronde). */
export async function setCategoryActive(actor: string, eventId: string, catId: string, active: boolean) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId), { active });
  await logAudit(eventId, { actor, action: "KATEGORI_STATUS", detail: `Kategori ${catId} ${active ? "diaktifkan" : "dinonaktifkan"}` });
}

/**
 * IMPOR KATEGORI DARI KATALOG — seluruh 116 baris dokumen "nama kategori.doc" (V2 bagian D).
 * Idempoten: kategori dengan normalizedName yang sudah ada DILEWATI (tidak menimpa).
 * Satu writeBatch per maks 450 operasi (aman di bawah batas 500 Firestore).
 */
export async function importCategoriesFromCatalog(
  actor: string,
  eventId: string,
  rows: { name: string; dances: string[]; line: number }[]
): Promise<{ added: number; skipped: number; names: string[] }> {
  if (rows.length === 0) err("Tidak ada kategori untuk diimpor");
  const db = getDb();
  // Kelompokkan baris dengan nama sama menjadi satu kategori multi-dance (V2-D: relasi kategori-dance)
  const groups = new Map<string, { name: string; dances: string[]; lines: number[] }>();
  for (const r of rows) {
    const g = groups.get(r.name) ?? { name: r.name, dances: [], lines: [] };
    for (const d of r.dances) if (!g.dances.includes(d)) g.dances.push(d);
    g.lines.push(r.line);
    groups.set(r.name, g);
  }
  const existing = await getDocs(collection(db, "events", eventId, "categories"));
  const existingNames = new Set(existing.docs.map((d) => (d.data() as { normalizedName?: string }).normalizedName));

  let added = 0;
  let skipped = 0;
  const addedNames: string[] = [];
  let batch = writeBatch(db);
  let ops = 0;
  let order = existing.size + 1;

  const commitAndReset = async () => {
    if (ops > 0) await batch.commit();
    batch = writeBatch(db);
    ops = 0;
  };

  for (const g of groups.values()) {
    const normalized = normalizeName(g.name);
    if (existingNames.has(normalized)) {
      skipped += 1;
      continue;
    }
    batch.set(doc(collection(db, "events", eventId, "categories")), {
      name: g.name,
      normalizedName: normalized,
      groupKey: normalized,
      order,
      dances: g.dances,
      active: true,
      sourceLines: g.lines,
      createdAt: serverTimestamp(),
    });
    existingNames.add(normalized);
    addedNames.push(g.name);
    order += 1;
    added += 1;
    ops += 1;
    if (ops >= 450) await commitAndReset();
  }
  await commitAndReset();
  await logAudit(eventId, {
    actor,
    action: "KATEGORI_IMPOR",
    detail: `Impor katalog: ${added} kategori ditambahkan (${addedNames.length ? addedNames[0] + (addedNames.length > 1 ? ` +${addedNames.length - 1} lainnya` : "") : "-"}), ${skipped} dilewati (sudah ada)`,
  });
  return { added, skipped, names: addedNames };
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
// Master dance per event (V2 bagian E)
// ---------------------------------------------------------------------------

export async function addEventDance(actor: string, eventId: string, code: string, name: string, order: number, custom: boolean) {
  const cleanCode = code.trim().toUpperCase();
  if (custom && !isValidCustomDanceCode(cleanCode)) err("Kode dance 1-6 huruf besar/angka");
  const db = getDb();
  const ref = doc(db, "events", eventId, "dances", cleanCode);
  const existing = await getDoc(ref);
  if (existing.exists()) err(`Kode dance "${cleanCode}" sudah ada`);
  await setDoc(ref, { code: cleanCode, name: name.trim() || cleanCode, active: true, order, custom });
  await logAudit(eventId, { actor, action: "DANCE_TAMBAH", detail: `Dance "${cleanCode}" (${name}) ditambahkan` });
}

export async function updateEventDance(actor: string, eventId: string, code: string, patch: { name?: string; active?: boolean }) {
  await updateDoc(doc(getDb(), "events", eventId, "dances", code), patch);
  await logAudit(eventId, { actor, action: "DANCE_UBAH", detail: `Dance ${code} diubah`, after: patch });
}

export async function deleteEventDance(actor: string, eventId: string, code: string, usedInCategories: number) {
  if (usedInCategories > 0) err(`Dance ${code} masih dipakai ${usedInCategories} kategori - nonaktifkan saja bila tidak ingin dipakai`);
  await deleteDoc(doc(getDb(), "events", eventId, "dances", code));
  await logAudit(eventId, { actor, action: "DANCE_HAPUS", detail: `Dance ${code} dihapus` });
}

export async function reorderEventDances(actor: string, eventId: string, list: WithId<{ order: number }>[], id: string, dir: -1 | 1) {
  const sorted = [...list].sort((a, b) => a.order - b.order);
  const idx = sorted.findIndex((x) => x.id === id);
  const swapWith = sorted[idx + dir];
  if (idx < 0 || !swapWith) return;
  const db = getDb();
  const batch = writeBatch(db);
  batch.update(doc(db, "events", eventId, "dances", id), { order: swapWith.order });
  batch.update(doc(db, "events", eventId, "dances", swapWith.id), { order: sorted[idx].order });
  await batch.commit();
  await logAudit(eventId, { actor, action: "DANCE_URUT", detail: `Urutan dance digeser ${dir > 0 ? "turun" : "naik"}` });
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

/**
 * Murni (tanpa Firestore): pilih peserta kategori asal yang boleh disalin ke tujuan.
 * Duplikat dilewati berdasarkan NO DADA atau NAMA (dinormalisasi) yang sudah ada di tujuan.
 */
export function pickCopyableParticipants(
  source: { bib: string; name: string }[],
  existingBibs: Set<string>,
  existingNames: Set<string>
): { copiable: { bib: string; name: string }[]; skipped: number } {
  const copiable: { bib: string; name: string }[] = [];
  let skipped = 0;
  for (const p of source) {
    if (existingBibs.has(p.bib) || existingNames.has(normalizeName(p.name))) {
      skipped += 1;
      continue;
    }
    copiable.push({ bib: p.bib, name: p.name });
    existingBibs.add(p.bib);
    existingNames.add(normalizeName(p.name));
  }
  return { copiable, skipped };
}

/**
 * V3.2 — Terapkan peserta dari kategori SEJENIS (nama sama, dance berbeda):
 * salin semua peserta kategori asal ke kategori tujuan (idempoten — no dada/nama
 * yang sudah ada dilewati). Urutan mengikuti kategori asal; status selalu "active";
 * dance & ronde kategori tujuan tetap dikelola terpisah.
 */
export async function copyParticipantsFromCategory(actor: string, eventId: string, fromCatId: string, toCatId: string): Promise<{ copied: number; skipped: number }> {
  if (fromCatId === toCatId) err("Kategori asal dan tujuan sama");
  const db = getDb();
  const fromSnap = await getDocs(query(collection(db, "events", eventId, "categories", fromCatId, "participants"), orderBy("order")));
  if (fromSnap.empty) return { copied: 0, skipped: 0 };
  const toSnap = await getDocs(collection(db, "events", eventId, "categories", toCatId, "participants"));
  const { copiable, skipped } = pickCopyableParticipants(
    fromSnap.docs.map((d) => d.data() as { bib: string; name: string }),
    new Set(toSnap.docs.map((d) => d.id)),
    new Set(toSnap.docs.map((d) => normalizeName((d.data() as { name: string }).name)))
  );
  if (copiable.length === 0) return { copied: 0, skipped };
  let copied = 0;
  await runTransaction(db, async (tx) => {
    const counterRef = doc(db, "events", eventId, "counters", "main");
    const counterSnap = await tx.get(counterRef);
    let nextOrder = (counterSnap.exists() ? (counterSnap.data().nextParticipantOrder ?? 1) : 1) as number;
    copiable.forEach((p) => {
      tx.set(doc(db, "events", eventId, "categories", toCatId, "participants", p.bib), {
        bib: p.bib,
        name: p.name,
        order: nextOrder,
        status: "active",
        eliminatedInRoundId: null,
        createdAt: serverTimestamp(),
      });
      nextOrder += 1;
      copied += 1;
    });
    tx.set(counterRef, { nextParticipantOrder: nextOrder }, { merge: true });
  });
  await logAudit(eventId, {
    actor,
    action: "PESERTA_TERAPKAN",
    detail: `Terapkan peserta antar kategori sejenis: ${copied} disalin, ${skipped} dilewati (sudah ada)`,
  });
  return { copied, skipped };
}

export async function updateParticipant(actor: string, eventId: string, catId: string, bib: string, patch: { name?: string }) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "participants", bib), patch);
  await logAudit(eventId, { actor, action: "PESERTA_UBAH", detail: `No. ${bib} diubah`, after: patch });
}

/**
 * Hapus peserta HANYA jika kategori belum punya suara sama sekali.
 * V3.3 PEMULIHAN: peserta dipindahkan ke tong sampah (participantsTrash) sebelum
 * dihapus, sehingga penghapusan tak sengaja bisa dipulihkan kembali.
 */
export async function deleteParticipant(actor: string, eventId: string, catId: string, bib: string) {
  const db = getDb();
  const rounds = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds"));
  for (const r of rounds.docs) {
    const votes = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", r.id, "votes"), limit(1)));
    if (!votes.empty) {
      err(`No. dada ${bib} tidak bisa dihapus: kategori ini sudah memiliki suara juri. Gunakan eliminasi untuk menggugurkan peserta.`);
    }
  }
  const ref = doc(db, "events", eventId, "categories", catId, "participants", bib);
  const snap = await getDoc(ref);
  if (!snap.exists()) err(`No. dada ${bib} tidak ditemukan`);
  const data = snap.data() as { name?: string };
  await setDoc(doc(db, "events", eventId, "categories", catId, "participantsTrash", bib), {
    ...data,
    bib,
    name: data.name ?? bib,
    deletedAt: serverTimestamp(),
    deletedBy: actor,
  });
  await deleteDoc(ref);
  await logAudit(eventId, { actor, action: "PESERTA_HAPUS", detail: `No. ${bib} dihapus — masih bisa dipulihkan lewat panel Pemulihan Peserta` });
}

// ---------------------------------------------------------------------------
// Pemulihan peserta (V3.3): pulihkan yang terhapus & aktifkan kembali yang gugur
// ---------------------------------------------------------------------------

/** Pulihkan peserta dari tong sampah ke daftar peserta (status aktif kembali). */
export async function restoreParticipantFromTrash(actor: string, eventId: string, catId: string, bib: string): Promise<string> {
  const db = getDb();
  const trashRef = doc(db, "events", eventId, "categories", catId, "participantsTrash", bib);
  const trashSnap = await getDoc(trashRef);
  if (!trashSnap.exists()) err(`No. dada ${bib} tidak ada di daftar pemulihan`);
  const data = trashSnap.data() as { name?: string; order?: number };
  const partRef = doc(db, "events", eventId, "categories", catId, "participants", bib);
  const partSnap = await getDoc(partRef);
  if (partSnap.exists()) err(`No. dada ${bib} sudah ada di daftar peserta — tidak perlu dipulihkan`);
  await setDoc(partRef, {
    bib,
    name: data.name ?? bib,
    order: data.order ?? 9999,
    status: "active",
    eliminatedInRoundId: null,
    createdAt: serverTimestamp(),
  });
  await deleteDoc(trashRef);
  const name = data.name ?? bib;
  await logAudit(eventId, { actor, action: "PESERTA_PULIHKAN", detail: `No. ${bib} - ${name} dipulihkan dari daftar terhapus` });
  return name;
}

/** Aktifkan kembali peserta yang gugur (mis. eliminasi tak sengaja / keputusan changed). */
export async function restoreEliminatedParticipant(actor: string, eventId: string, catId: string, bib: string, name: string) {
  await updateDoc(doc(getDb(), "events", eventId, "categories", catId, "participants", bib), {
    status: "active",
    eliminatedInRoundId: null,
  });
  await logAudit(eventId, { actor, action: "PESERTA_PULIHKAN", detail: `No. ${bib} - ${name} diaktifkan kembali (sebelumnya gugur)` });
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
  if (!votes.empty) err("Ronde sudah berisi suara - gunakan RESET RONDE bila ingin memulai ulang");
  const drafts = await getDocs(query(collection(db, "events", eventId, "categories", catId, "rounds", roundId, "drafts"), limit(1)));
  if (!drafts.empty) err("Ronde masih punya draft juri - gunakan RESET RONDE bila ingin memulai ulang");
  await deleteDoc(doc(db, "events", eventId, "categories", catId, "rounds", roundId));
  await logAudit(eventId, { actor, action: "RONDE_HAPUS", detail: `Ronde ${roundLabel} dihapus` });
}

/**
 * RESET RONDE (V2 bagian L): hapus SEMUA draft + suara pada ronde, kembalikan status ke pending.
 * Dipakai bila operator salah buka ronde / perlu penjurian ulang. TIDAK menyentuh ronde lain.
 */
export async function resetRound(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string): Promise<{ votes: number; drafts: number }> {
  const db = getDb();
  const votes = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds", roundId, "votes"));
  const drafts = await getDocs(collection(db, "events", eventId, "categories", catId, "rounds", roundId, "drafts"));
  await deleteAllDocs(`events/${eventId}/categories/${catId}/rounds/${roundId}/votes`);
  await deleteAllDocs(`events/${eventId}/categories/${catId}/rounds/${roundId}/drafts`);
  await updateDoc(doc(db, "events", eventId, "categories", catId, "rounds", roundId), {
    status: "pending",
    advancedBibs: [],
    eliminatedBibs: [],
    version: increment(1),
  });
  await logAudit(eventId, { actor, action: "RONDE_RESET", detail: `Ronde ${roundLabel} direset: ${votes.size} suara + ${drafts.size} draft dihapus, status kembali pending` });
  return { votes: votes.size, drafts: drafts.size };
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

/**
 * V3.3 LANJUTKAN OTOMATIS tanpa eliminasi (autoAdvance ON + autoEliminate OFF):
 * semua peserta AKTIF lolos ke ronde berikutnya, tidak ada yang digugurkan.
 * Satu transaksi: validasi ulang status ronde + kelengkapan suara, finalisasi ronde,
 * buat ronde berikutnya, set kategori/ronde aktif, tulis audit log.
 */
export async function advanceAllParticipants(
  actor: string,
  eventId: string,
  catId: string,
  data: EliminationContextData
): Promise<{ advanced: string[]; nextRoundId: string | null }> {
  const db = getDb();
  const roundRef = doc(db, "events", eventId, "categories", catId, "rounds", data.round.id);

  return runTransaction(db, async (tx) => {
    const roundSnap = await tx.get(roundRef);
    if (!roundSnap.exists()) err("Ronde tidak ditemukan");
    const round = roundSnap.data() as { type: RoundType; index: number; status: string };
    if (round.status !== "closed") err(`Ronde belum ditutup (status: ${round.status})`);

    // Validasi ulang kelengkapan suara di dalam transaksi (id deterministik {judgeId}_{dance})
    const activeJudges = data.judges.filter((j) => j.active);
    const voteRefs = activeJudges.flatMap((j) =>
      data.dances.map((d) => doc(db, "events", eventId, "categories", catId, "rounds", data.round.id, "votes", `${j.id}_${d}`))
    );
    const voteSnaps = await Promise.all(voteRefs.map((r) => tx.get(r)));
    if (voteSnaps.some((s) => !s.exists())) err("Belum semua juri aktif mengirim nilai untuk semua dansa");

    const activeBibs = data.participants.filter((p) => p.status === "active").map((p) => p.bib);
    if (activeBibs.length === 0) err("Tidak ada peserta aktif untuk dilanjutkan");

    tx.update(roundRef, {
      status: "finalized",
      advancedBibs: activeBibs,
      eliminatedBibs: [],
      version: increment(1),
    });

    let nextRoundId: string | null = null;
    const nextType = nextRoundType(round.type);
    if (nextType) {
      nextRoundId = doc(collection(db, "events", eventId, "categories", catId, "rounds")).id;
      tx.set(doc(db, "events", eventId, "categories", catId, "rounds", nextRoundId), {
        type: nextType,
        index: round.index + 1,
        quota: suggestQuota(nextType, activeBibs.length),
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
      action: "RONDE_LANJUT",
      detail: `Ronde ${round.index} (${round.type}): ${activeBibs.length} peserta lanjut ke ${nextType ?? "akhir kategori"} tanpa eliminasi (lanjutkan otomatis)`,
      after: { advanced: activeBibs, nextRoundId },
      createdAt: serverTimestamp(),
    });

    return { advanced: activeBibs, nextRoundId };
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
