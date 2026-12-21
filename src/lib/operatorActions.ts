/**
 * Semua aksi operator (mutasi Supabase v4.0 — pengganti Firestore).
 * - Nomor urut peserta dihitung PER KATEGORI (1..n per kategori — bukan counter global).
 * - Eliminasi/lanjut/reset/rollback diproses server lewat RPC Postgres (atomik).
 * - Tanpa audit log (fitur dihapus di v4.0 atas permintaan).
 */
import { isClient, sb, sbErrorText } from "./supabase";
import { BizError } from "./errors";
import { normalizeName, compareBibs } from "./normalize";
import { computeRecallResults, decideRecall, computeRule10, computeRule11, nextRoundType, suggestQuota } from "./scoring";
import { evaluateElimination, type TieResolution } from "./elimination";
import { DEFAULT_DANCES, isValidCustomDanceCode } from "./dances";
import type { EventStatus, RoundType, WithId } from "./types";

function err(msg: string): never { throw new BizError(msg); }

function throwIfErr(e: { message?: string } | null) {
  if (e) throw new Error(sbErrorText(e));
}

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
  const db = sb();
  const dup = await db.from("events").select("id").eq("code", cleanCode).limit(1);
  if (dup.data && dup.data.length > 0) err(`Kode lomba "${cleanCode}" sudah dipakai event lain`);
  const { data, error } = await db
    .from("events")
    .insert({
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
    })
    .select("id")
    .single();
  throwIfErr(error);
  const eventId = String(data!.id);
  // Master dance default per event (dikelola operator di tab Kategori)
  const { error: dErr } = await db.from("dances").insert(
    DEFAULT_DANCES.map((d, i) => ({ event_id: eventId, code: d.code, name: d.name, active: true, ord: i + 1, custom: false }))
  );
  if (dErr) console.warn("Master dance gagal dibuat:", dErr.message);
  return eventId;
}

export async function updateEvent(
  actor: string,
  eventId: string,
  patch: { name?: string; status?: EventStatus; pointsTable?: number[]; date?: string; location?: string; description?: string; pinRequired?: boolean; watermark_text?: string }
) {
  const row: Record<string, unknown> = { ...patch };
  const { error } = await sb().from("events").update(row).eq("id", eventId);
  throwIfErr(error);
}

/** V3.3 — Saklar otomatisasi ronde (kartu "Otomatisasi Ronde" di tab Ronde & Eliminasi). */
export async function setEventAutomation(
  actor: string,
  eventId: string,
  patch: { autoEliminate?: boolean; autoAdvance?: boolean; autoTieResolution?: "all" | "eliminate" }
) {
  const row: Record<string, unknown> = {};
  if (patch.autoEliminate !== undefined) row.auto_eliminate = patch.autoEliminate;
  if (patch.autoAdvance !== undefined) row.auto_advance = patch.autoAdvance;
  if (patch.autoTieResolution !== undefined) row.auto_tie_resolution = patch.autoTieResolution;
  const { error } = await sb().from("events").update(row).eq("id", eventId);
  throwIfErr(error);
}

/** Ganti kode lomba (dipakai juri untuk login) dengan validasi keunikan. */
export async function updateEventCode(actor: string, eventId: string, code: string): Promise<void> {
  const cleanCode = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,24}$/.test(cleanCode)) err("Kode lomba 3-24 karakter (huruf besar, angka, - atau _)");
  const db = sb();
  const dup = await db.from("events").select("id").eq("code", cleanCode).limit(1);
  const dupList = (dup.data ?? []) as { id: string }[];
  if (dupList.length > 0 && dupList[0].id !== eventId) err(`Kode lomba "${cleanCode}" sudah dipakai event lain`);
  const { error } = await db.from("events").update({ code: cleanCode }).eq("id", eventId);
  throwIfErr(error);
}

export async function deleteEventFull(actor: string, eventId: string): Promise<void> {
  // Semua tabel anak punya ON DELETE CASCADE — satu delete membersihkan semuanya.
  const { error } = await sb().from("events").delete().eq("id", eventId);
  throwIfErr(error);
}

export async function setActiveRound(actor: string, eventId: string, catId: string | null, roundId: string | null) {
  const { error } = await sb().from("events").update({ active_category_id: catId, active_round_id: roundId }).eq("id", eventId);
  throwIfErr(error);
}

/**
 * GO-LIVE 1 KLIK (V3.1): buka ronde + set kategori/ronde aktif + konfirmasi SEMUA sesi juri
 * dalam SATU RPC Postgres — semua tablet juri berubah <1 detik lewat realtime.
 */
export async function openRoundLive(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string) {
  const { data, error } = await sb().rpc("open_round_live", { p_event: eventId, p_cat: catId, p_round: roundId });
  throwIfErr(error);
  return (data as { confirmed?: number } | null)?.confirmed ?? 0;
}

/**
 * Aktifkan kategori dari kartu (tab Kategori): pilih ronde target otomatis —
 * ronde aktif bila milik kategori ini, kalau tidak ronde pertama kategori —
 * lalu go-live via openRoundLive. Kategori tanpa ronde tetap sekadar "aktif".
 */
export async function activateCategoryLive(actor: string, eventId: string, catId: string, catName: string) {
  const db = sb();
  const { data: evData, error: evErr } = await db.from("events").select("active_category_id, active_round_id").eq("id", eventId).single();
  throwIfErr(evErr);
  const ev = (evData ?? {}) as { active_category_id?: string | null; active_round_id?: string | null };
  let roundId: string | null = null;
  if (ev.active_category_id === catId && ev.active_round_id) {
    const { data: r } = await db.from("rounds").select("id, index, type, status").eq("id", ev.active_round_id).maybeSingle();
    if (r) roundId = String(r.id);
  }
  if (!roundId) {
    const { data: rs } = await db.from("rounds").select("id, index, type").eq("category_id", catId).order("index").limit(1);
    if (rs && rs.length > 0) roundId = String(rs[0].id);
  }
  if (roundId) {
    await openRoundLive(actor, eventId, catId, roundId, catName);
  } else {
    await setActiveRound(actor, eventId, catId, null);
  }
}

// ---------------------------------------------------------------------------
// Juri
// ---------------------------------------------------------------------------

export async function addJudge(actor: string, eventId: string, name: string, pin: string, order: number, allowedCategories?: string[]): Promise<string> {
  if (!name.trim()) err("Nama juri wajib diisi");
  const cleanPin = pin.trim();
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) err("PIN harus 4-6 angka (atau dikosongkan bila mode tanpa PIN)");
  const db = sb();
  const { data, error } = await db
    .from("judges")
    .insert({
      event_id: eventId,
      name: name.trim(),
      ord: order,
      active: true,
      ...(allowedCategories && allowedCategories.length > 0 ? { allowed_categories: allowedCategories } : {}),
    })
    .select("id")
    .single();
  throwIfErr(error);
  const judgeId = String(data!.id);
  if (cleanPin) await upsertJudgePin(eventId, judgeId, cleanPin);
  return judgeId;
}

async function upsertJudgePin(eventId: string, judgeId: string, pin: string | null) {
  const db = sb();
  const { data: existing } = await db.from("event_pins").select("pins").eq("event_id", eventId).maybeSingle();
  const pins = ((existing?.pins as Record<string, string> | null) ?? {});
  if (pin === null) delete pins[judgeId];
  else pins[judgeId] = pin;
  const { error } = await db.from("event_pins").upsert({ event_id: eventId, pins }, { onConflict: "event_id" });
  throwIfErr(error);
}

/** Buat cepat N juri sekaligus: "Juri 1..N" + satu PIN bersama (opsional). Spesifikasi V2 B.2. */
export async function quickAddJudges(actor: string, eventId: string, count: number, sharedPin: string, startOrder: number): Promise<string[]> {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n < 1 || n > 40) err("Jumlah juri 1-40");
  const cleanPin = sharedPin.trim();
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) err("PIN harus 4-6 angka (atau dikosongkan bila mode tanpa PIN)");
  const db = sb();
  const rows = Array.from({ length: n }, (_, i) => ({
    event_id: eventId,
    name: `Juri ${startOrder + i}`,
    ord: startOrder + i,
    active: true,
  }));
  const { data, error } = await db.from("judges").insert(rows).select("id");
  throwIfErr(error);
  const ids = (data ?? []).map((r) => String(r.id));
  if (cleanPin) {
    const pins = Object.fromEntries(ids.map((id) => [id, cleanPin]));
    const { error: pErr } = await db.from("event_pins").upsert({ event_id: eventId, pins }, { onConflict: "event_id" });
    throwIfErr(pErr);
  }
  return ids;
}

export async function updateJudge(actor: string, eventId: string, judgeId: string, patch: { name?: string; active?: boolean; order?: number; allowedCategories?: string[] }) {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.active !== undefined) row.active = patch.active;
  if (patch.order !== undefined) row.ord = patch.order;
  if (patch.allowedCategories !== undefined) row.allowed_categories = patch.allowedCategories;
  const { error } = await sb().from("judges").update(row).eq("id", judgeId);
  throwIfErr(error);
}

export async function setJudgePin(actor: string, eventId: string, judgeId: string, pin: string) {
  if (!/^\d{4,6}$/.test(pin)) err("PIN harus 4-6 angka");
  await upsertJudgePin(eventId, judgeId, pin);
}

export async function deleteJudge(actor: string, eventId: string, judgeId: string, judgeName: string) {
  const db = sb();
  const { error } = await db.from("judges").delete().eq("id", judgeId);
  throwIfErr(error);
  await upsertJudgePin(eventId, judgeId, null);
}

/**
 * Geser urutan dokumen satu langkah (tombol naik/turun).
 * basePath format lama Firestore: ["events", <eventId>, "judges"] atau
 * ["events", <eventId>, "categories", <catId>, "participants"].
 */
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
  await swapOrders(basePath, id, swapWith.id, swapWith.order, sorted[idx].order);
}

async function swapOrders(basePath: string[], idA: string, idB: string, orderA: number, orderB: number) {
  const { table, idField } = tableFromBasePath(basePath);
  const db = sb();
  const { error: e1 } = await db.from(table).update({ ord: orderA }).eq(idField, idA);
  throwIfErr(e1);
  const { error: e2 } = await db.from(table).update({ ord: orderB }).eq(idField, idB);
  throwIfErr(e2);
}

function tableFromBasePath(basePath: string[]): { table: string; idField: string; catId?: string } {
  const last = basePath[basePath.length - 1];
  if (last === "participants") return { table: "participants", idField: "id", catId: basePath[3] };
  if (last === "categories") return { table: "categories", idField: "id" };
  if (last === "judges") return { table: "judges", idField: "id" };
  if (last === "dances") return { table: "dances", idField: "code" };
  err(`Urutan tidak didukung untuk ${last}`);
}

/**
 * Murni (tanpa I/O): susun ulang daftar sehingga `id` menempati `targetIndex`.
 * Dipakai geser-drag & "pindah ke posisi".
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

/** Pindahkan dokumen ke posisi target (semua `order` yang berubah ditulis). */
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
  const { table, idField } = tableFromBasePath(basePath);
  const db = sb();
  const updates = next.filter((x, i) => x.order !== i).map((x, i) => ({ id: x.id, order: i }));
  for (const u of updates) {
    const { error } = await db.from(table).update({ ord: u.order }).eq(idField, u.id);
    throwIfErr(error);
  }
}

export async function revokeSession(actor: string, eventId: string, uid: string, judgeId: string) {
  const { error } = await sb().from("judge_sessions").delete().eq("uid", uid);
  throwIfErr(error);
}

export async function confirmSession(actor: string, eventId: string, uid: string, judgeId: string) {
  const { error } = await sb().from("judge_sessions").update({ confirmed: true }).eq("uid", uid);
  throwIfErr(error);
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

/** Nomor urut kategori berikutnya = max(order) event + 1. */
async function nextCategoryOrder(eventId: string): Promise<number> {
  const { data } = await sb().from("categories").select("ord").eq("event_id", eventId).order("ord", { ascending: false }).limit(1);
  return ((data?.[0] as { ord?: number } | undefined)?.ord ?? 0) + 1;
}

/**
 * Buat kategori baru. Bila nama (setelah normalisasi) sudah ada, TIDAK langsung dibuat:
 * dikembalikan duplikat agar operator memilih gabungkan / buat terpisah.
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
  const db = sb();
  const normalized = normalizeName(name);
  const dup = await db.from("categories").select("id, name").eq("event_id", eventId).eq("normalized_name", normalized).limit(1);
  if (dup.data && dup.data.length > 0 && !opts?.duplicateKey) {
    return { ok: false, duplicateId: String(dup.data[0].id), duplicateName: String(dup.data[0].name) };
  }
  const order = await nextCategoryOrder(eventId);
  const { data, error } = await db
    .from("categories")
    .insert({
      event_id: eventId,
      name: name.trim(),
      normalized_name: normalized,
      group_key: opts?.duplicateKey ?? normalized,
      ord: order,
      dances,
      active: true,
      ...(opts?.sourceLines && opts.sourceLines.length > 0 ? { source_lines: opts.sourceLines } : {}),
    })
    .select("id")
    .single();
  throwIfErr(error);
  return { ok: true, id: String(data!.id) };
}

/** Aktifkan / nonaktifkan kategori. */
export async function setCategoryActive(actor: string, eventId: string, catId: string, active: boolean) {
  const { error } = await sb().from("categories").update({ active }).eq("id", catId);
  throwIfErr(error);
}

/**
 * IMPOR KATEGORI DARI KATALOG — seluruh 117 baris katalog (V2 bagian D).
 * Idempoten: kategori dengan normalized_name yang sudah ada DILEWATI.
 */
export async function importCategoriesFromCatalog(
  actor: string,
  eventId: string,
  rows: { name: string; dances: string[]; line: number }[]
): Promise<{ added: number; skipped: number; names: string[] }> {
  if (rows.length === 0) err("Tidak ada kategori untuk diimpor");
  const db = sb();
  const groups = new Map<string, { name: string; dances: string[]; lines: number[] }>();
  for (const r of rows) {
    const g = groups.get(r.name) ?? { name: r.name, dances: [], lines: [] };
    for (const d of r.dances) if (!g.dances.includes(d)) g.dances.push(d);
    g.lines.push(r.line);
    groups.set(r.name, g);
  }
  const existing = await db.from("categories").select("normalized_name").eq("event_id", eventId);
  const existingNames = new Set(((existing.data ?? []) as { normalized_name: string }[]).map((r) => r.normalized_name));

  let order = await nextCategoryOrder(eventId);
  const toInsert: Record<string, unknown>[] = [];
  const addedNames: string[] = [];
  let skipped = 0;
  for (const g of groups.values()) {
    const normalized = normalizeName(g.name);
    if (existingNames.has(normalized)) {
      skipped += 1;
      continue;
    }
    toInsert.push({
      event_id: eventId,
      name: g.name,
      normalized_name: normalized,
      group_key: normalized,
      ord: order++,
      dances: g.dances,
      active: true,
      source_lines: g.lines,
    });
    existingNames.add(normalized);
    addedNames.push(g.name);
  }
  if (toInsert.length > 0) {
    const { error } = await db.from("categories").insert(toInsert);
    throwIfErr(error);
  }
  return { added: addedNames.length, skipped, names: addedNames };
}

export async function updateCategory(actor: string, eventId: string, catId: string, patch: { name?: string; dances?: string[]; groupKey?: string }) {
  const row: Record<string, unknown> = {};
  if (patch.name) {
    row.name = patch.name.trim();
    row.normalized_name = normalizeName(patch.name);
  }
  if (patch.dances) row.dances = patch.dances;
  if (patch.groupKey) row.group_key = patch.groupKey;
  const { error } = await sb().from("categories").update(row).eq("id", catId);
  throwIfErr(error);
}

export async function deleteCategory(actor: string, eventId: string, catId: string, catName: string) {
  const db = sb();
  const { data: votes } = await db.from("votes").select("id").eq("category_id", catId).limit(1);
  if (votes && votes.length > 0) err(`Kategori "${catName}" sudah memiliki suara dan tidak bisa dihapus`);
  const { data: drafts } = await db.from("drafts").select("id").eq("category_id", catId).limit(1);
  if (drafts && drafts.length > 0) err(`Kategori "${catName}" masih punya draft juri — hapus ronde/draft dulu`);
  const { error } = await db.from("categories").delete().eq("id", catId);
  throwIfErr(error);
}

/** Gabungkan kategori terpilih jadi SATU grup hasil (group_key sama, manual). */
export async function mergeCategories(actor: string, eventId: string, catIds: string[], label: string) {
  if (catIds.length < 2) err("Pilih minimal 2 kategori untuk digabungkan");
  const groupKey = `manual-${Date.now()}`;
  const { error } = await sb().from("categories").update({ group_key: groupKey }).in("id", catIds);
  throwIfErr(error);
  return groupKey;
}

/** Urai gabungan: kembalikan group_key kategori ke nama ternormalisasinya. */
export async function unmergeCategory(actor: string, eventId: string, catId: string, catName: string) {
  const { error } = await sb().from("categories").update({ group_key: normalizeName(catName) }).eq("id", catId);
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// Master dance per event (V2 bagian E)
// ---------------------------------------------------------------------------

export async function addEventDance(actor: string, eventId: string, code: string, name: string, order: number, custom: boolean) {
  const cleanCode = code.trim().toUpperCase();
  if (custom && !isValidCustomDanceCode(cleanCode)) err("Kode dance 1-6 huruf besar/angka");
  const db = sb();
  const existing = await db.from("dances").select("code").eq("event_id", eventId).eq("code", cleanCode).limit(1);
  if (existing.data && existing.data.length > 0) err(`Kode dance "${cleanCode}" sudah ada`);
  const { error } = await db.from("dances").insert({ event_id: eventId, code: cleanCode, name: name.trim() || cleanCode, active: true, ord: order, custom });
  throwIfErr(error);
}

export async function updateEventDance(actor: string, eventId: string, code: string, patch: { name?: string; active?: boolean }) {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.active !== undefined) row.active = patch.active;
  const { error } = await sb().from("dances").update(row).eq("event_id", eventId).eq("code", code);
  throwIfErr(error);
}

export async function deleteEventDance(actor: string, eventId: string, code: string, usedInCategories: number) {
  if (usedInCategories > 0) err(`Dance ${code} masih dipakai ${usedInCategories} kategori — nonaktifkan saja bila tidak ingin dipakai`);
  const { error } = await sb().from("dances").delete().eq("event_id", eventId).eq("code", code);
  throwIfErr(error);
}

export async function reorderEventDances(actor: string, eventId: string, list: WithId<{ order: number }>[], id: string, dir: -1 | 1) {
  const sorted = [...list].sort((a, b) => a.order - b.order);
  const idx = sorted.findIndex((x) => x.id === id);
  const swapWith = sorted[idx + dir];
  if (idx < 0 || !swapWith) return;
  const db = sb();
  const { error: e1 } = await db.from("dances").update({ ord: swapWith.order }).eq("event_id", eventId).eq("code", id);
  throwIfErr(e1);
  const { error: e2 } = await db.from("dances").update({ ord: sorted[idx].order }).eq("event_id", eventId).eq("code", swapWith.id);
  throwIfErr(e2);
}

// ---------------------------------------------------------------------------
// Peserta
// ---------------------------------------------------------------------------

const BIB_RE = /^[A-Za-z0-9_-]{1,16}$/;

/** Nomor urut peserta berikutnya = max(order) KATEGORI INI + 1 (bukan counter global). */
async function nextParticipantOrder(catId: string): Promise<number> {
  const { data } = await sb().from("participants").select("ord").eq("category_id", catId).order("ord", { ascending: false }).limit(1);
  return ((data?.[0] as { ord?: number } | undefined)?.ord ?? 0) + 1;
}

export async function addParticipant(actor: string, eventId: string, catId: string, bib: string, name: string) {
  const cleanBib = bib.trim();
  if (!BIB_RE.test(cleanBib)) err("No. dada hanya boleh huruf/angka/-/_ (maks 16)");
  if (!name.trim()) err("Nama peserta wajib diisi");
  const db = sb();
  const existing = await db.from("participants").select("id, deleted").eq("category_id", catId).eq("bib", cleanBib).limit(1);
  const row = (existing.data?.[0] ?? null) as { id: string; deleted: boolean } | null;
  if (row && !row.deleted) err(`No. dada ${cleanBib} sudah terpakai`);
  if (row && row.deleted) {
    // Bangunkan kembali dari tong sampah
    const { error } = await db.from("participants").update({ deleted: false, deleted_at: null, name: name.trim(), status: "active" }).eq("id", row.id);
    throwIfErr(error);
    return;
  }
  const order = await nextParticipantOrder(catId);
  const { error } = await db.from("participants").insert({
    event_id: eventId, category_id: catId, bib: cleanBib, name: name.trim(), ord: order, status: "active",
  });
  throwIfErr(error);
}

/**
 * Parse tempelan untuk Impor Massal. Format per baris:
 *   "no dada,nama"  ATAU  nama saja (no dada dibuat otomatis mulai dari
 *   no dada terbesar di tempelan + 1 — atau 1 bila tidak ada).
 */
export function parseBulkParticipants(text: string): { bib: string; name: string }[] {
  const out: { bib: string; name: string }[] = [];
  const seen = new Set<string>();
  const pendingNames: string[] = [];
  let maxBib = 0;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Tahap 1: kumpulkan baris; baris satu kolom = nama saja (no dada otomatis nanti)
  for (const line of lines) {
    const parts = line.split(/[,;\t]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.length === 1) {
      pendingNames.push(parts[0]);
      continue;
    }
    const [bib, name] = parts;
    if (!BIB_RE.test(bib)) continue;
    if (seen.has(bib)) continue;
    seen.add(bib);
    const n = parseInt(bib, 10);
    if (Number.isFinite(n)) maxBib = Math.max(maxBib, n);
    out.push({ bib, name });
  }
  // Tahap 2: nama tanpa no dada -> nomor otomatis lanjutan
  for (const name of pendingNames) {
    maxBib += 1;
    const bib = String(maxBib);
    if (seen.has(bib)) continue;
    seen.add(bib);
    out.push({ bib, name });
  }
  return out;
}

/** Impor massal dari tempelan Excel/CSV/hasil tombol Salin. Sekali insert batch. */
export async function bulkImportParticipants(actor: string, eventId: string, catId: string, rows: { bib: string; name: string }[]): Promise<{ added: string[]; skipped: string[] }> {
  const db = sb();
  const added: string[] = [];
  const skipped: string[] = [];
  const existing = await db.from("participants").select("bib").eq("category_id", catId).eq("deleted", false);
  const existingBibs = new Set(((existing.data ?? []) as { bib: string }[]).map((r) => r.bib));
  let order = await nextParticipantOrder(catId);
  const toInsert: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (existingBibs.has(row.bib)) {
      skipped.push(row.bib);
      continue;
    }
    toInsert.push({ event_id: eventId, category_id: catId, bib: row.bib, name: row.name, ord: order++, status: "active" });
    existingBibs.add(row.bib);
    added.push(row.bib);
  }
  if (toInsert.length > 0) {
    const { error } = await db.from("participants").insert(toInsert);
    throwIfErr(error);
  }
  return { added, skipped };
}

/**
 * Murni (tanpa I/O): pilih peserta kategori asal yang boleh disalin ke tujuan.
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

/** Bangun teks "no dada,nama" dari daftar peserta — untuk tombol SALIN PESERTA. */
export function buildParticipantCopyText(list: { bib: string; name: string }[]): string {
  return [...list]
    .sort((a, b) => compareBibs(a.bib, b.bib))
    .map((p) => `${p.bib},${p.name}`)
    .join("\n");
}

/**
 * V3.2 — Terapkan peserta dari kategori SEJENIS (nama sama, dance berbeda):
 * salin semua peserta kategori asal ke kategori tujuan (idempoten).
 */
export async function copyParticipantsFromCategory(actor: string, eventId: string, fromCatId: string, toCatId: string): Promise<{ copied: number; skipped: number }> {
  if (fromCatId === toCatId) err("Kategori asal dan tujuan sama");
  const db = sb();
  const from = await db.from("participants").select("bib, name, ord").eq("category_id", fromCatId).eq("deleted", false).order("ord");
  const fromRows = (from.data ?? []) as { bib: string; name: string }[];
  if (fromRows.length === 0) return { copied: 0, skipped: 0 };
  const to = await db.from("participants").select("bib, name").eq("category_id", toCatId).eq("deleted", false);
  const toRows = (to.data ?? []) as { bib: string; name: string }[];
  const { copiable, skipped } = pickCopyableParticipants(
    fromRows,
    new Set(toRows.map((r) => r.bib)),
    new Set(toRows.map((r) => normalizeName(r.name)))
  );
  if (copiable.length === 0) return { copied: 0, skipped };
  let order = await nextParticipantOrder(toCatId);
  const toInsert = copiable.map((p) => ({ event_id: eventId, category_id: toCatId, bib: p.bib, name: p.name, ord: order++, status: "active" }));
  const { error } = await db.from("participants").insert(toInsert);
  throwIfErr(error);
  return { copied: copiable.length, skipped };
}

export async function updateParticipant(actor: string, eventId: string, catId: string, bib: string, patch: { name?: string }) {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  const { error } = await sb().from("participants").update(row).eq("category_id", catId).eq("bib", bib).eq("deleted", false);
  throwIfErr(error);
}

/**
 * Hapus peserta HANYA jika kategori belum punya suara sama sekali.
 * V3.3 PEMULIHAN: peserta ditandai deleted (tong sampah) sehingga bisa dipulihkan.
 */
export async function deleteParticipant(actor: string, eventId: string, catId: string, bib: string) {
  const db = sb();
  const { data: votes } = await db.from("votes").select("id").eq("category_id", catId).limit(1);
  if (votes && votes.length > 0) {
    err(`No. dada ${bib} tidak bisa dihapus: kategori ini sudah memiliki suara juri. Gunakan eliminasi untuk menggugurkan peserta.`);
  }
  const { error } = await db.from("participants").update({ deleted: true, deleted_at: new Date().toISOString() }).eq("category_id", catId).eq("bib", bib).eq("deleted", false);
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// Pemulihan peserta (V3.3): pulihkan yang terhapus & aktifkan kembali yang gugur
// ---------------------------------------------------------------------------

/** Pulihkan peserta dari tong sampah ke daftar peserta (status aktif kembali). */
export async function restoreParticipantFromTrash(actor: string, eventId: string, catId: string, bib: string): Promise<string> {
  const db = sb();
  const { data: trash } = await db.from("participants").select("id, name, bib").eq("category_id", catId).eq("bib", bib).eq("deleted", true).limit(1);
  const row = (trash?.[0] ?? null) as { id: string; name: string; bib: string } | null;
  if (!row) throw new Error(`No. dada ${bib} tidak ada di daftar pemulihan`);
  const { error } = await db.from("participants").update({ deleted: false, deleted_at: null, status: "active" }).eq("id", row.id);
  throwIfErr(error);
  return row.name ?? bib;
}

/** Aktifkan kembali peserta yang gugur (mis. eliminasi tak sengaja). */
export async function restoreEliminatedParticipant(actor: string, eventId: string, catId: string, bib: string, name: string) {
  const { error } = await sb().from("participants").update({ status: "active", eliminated_in_round_id: null, eliminated_at: null })
    .eq("category_id", catId).eq("bib", bib).eq("deleted", false);
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// Ronde
// ---------------------------------------------------------------------------

export async function createRound(actor: string, eventId: string, catId: string, type: RoundType, quota: number, activeCount: number): Promise<string> {
  const db = sb();
  const { data: maxIdx } = await db.from("rounds").select("index").eq("category_id", catId).order("index", { ascending: false }).limit(1);
  const index = ((maxIdx?.[0] as { index?: number } | undefined)?.index ?? 0) + 1;
  const q = quota > 0 ? quota : suggestQuota(type, activeCount);
  const { data, error } = await db
    .from("rounds")
    .insert({ event_id: eventId, category_id: catId, type, index, quota: q, status: "pending", advanced_bibs: [], eliminated_bibs: [], version: 0 })
    .select("id")
    .single();
  throwIfErr(error);
  return String(data!.id);
}

export async function updateRound(actor: string, eventId: string, catId: string, roundId: string, patch: { quota?: number }) {
  const row: Record<string, unknown> = {};
  if (patch.quota !== undefined) row.quota = patch.quota;
  const { error } = await sb().from("rounds").update(row).eq("id", roundId);
  throwIfErr(error);
}

export async function setRoundStatus(actor: string, eventId: string, catId: string, roundId: string, status: "pending" | "open" | "closed", roundLabel: string) {
  const db = sb();
  const { error } = await db.from("rounds").update({ status }).eq("id", roundId);
  throwIfErr(error);
  if (status === "open") await setActiveRound(actor, eventId, catId, roundId);
}

export async function deleteRound(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string) {
  const db = sb();
  const { data: votes } = await db.from("votes").select("id").eq("round_id", roundId).limit(1);
  if (votes && votes.length > 0) err("Ronde sudah berisi suara — gunakan RESET RONDE bila ingin memulai ulang");
  const { data: drafts } = await db.from("drafts").select("id").eq("round_id", roundId).limit(1);
  if (drafts && drafts.length > 0) err("Ronde masih punya draft juri — gunakan RESET RONDE bila ingin memulai ulang");
  const { error } = await db.from("rounds").delete().eq("id", roundId);
  throwIfErr(error);
}

/**
 * RESET RONDE (V2 bagian L): hapus SEMUA draft + suara pada ronde, status ke pending.
 * Server-side atomik via RPC reset_round.
 */
export async function resetRound(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string): Promise<{ votes: number; drafts: number }> {
  const { data, error } = await sb().rpc("reset_round", { p_round: roundId });
  throwIfErr(error);
  const res = (data ?? {}) as { votes?: number; drafts?: number };
  return { votes: res.votes ?? 0, drafts: res.drafts ?? 0 };
}

// ---------------------------------------------------------------------------
// Kunci / buka kunci / reset / edit skor
// ---------------------------------------------------------------------------

export async function unlockVote(actor: string, eventId: string, catId: string, roundId: string, voteId: string, judgeId: string, dance: string) {
  const { error } = await sb().from("votes").update({ locked: false }).eq("id", voteId);
  throwIfErr(error);
}

export async function lockAllVotes(actor: string, eventId: string, catId: string, roundId: string, voteIds: string[]) {
  const { error } = await sb().from("votes").update({ locked: true }).in("id", voteIds);
  throwIfErr(error);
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
  const db = sb();
  const { error: e1 } = await db.from("votes").delete().eq("round_id", roundId).eq("judge_id", judgeId);
  throwIfErr(e1);
  const { error: e2 } = await db.from("drafts").delete().eq("round_id", roundId).eq("judge_id", judgeId);
  throwIfErr(e2);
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
  if (!reason.trim()) err("Alasan edit wajib diisi");
  const row: Record<string, unknown> = { locked: true };
  if (patch.recall) row.recall = patch.recall;
  if (patch.ranking) row.ranking = patch.ranking;
  const { error } = await sb().from("votes").update(row).eq("id", voteId);
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// ELIMINASI AMAN — evaluasi klien + RPC server atomik (apply_round_result)
// ---------------------------------------------------------------------------

export interface EliminationContextData {
  dances: string[];
  judges: { id: string; name: string; active: boolean }[];
  participants: { bib: string; name: string; status: "active" | "eliminated" }[];
  votes: { judgeId: string; dance: string; recall?: string[]; ranking?: Record<string, number> }[];
  round: { id: string; type: RoundType; status: string; quota: number; index: number };
}

export async function performElimination(
  actor: string,
  eventId: string,
  catId: string,
  data: EliminationContextData,
  resolution: TieResolution,
  manualAdvancing?: string[]
): Promise<{ advanced: string[]; eliminated: string[]; nextRoundId: string | null }> {
  const db = sb();
  const { data: roundRow, error: rErr } = await db.from("rounds").select("type, index, quota, status").eq("id", data.round.id).single();
  throwIfErr(rErr);
  const round = roundRow as { type: RoundType; index: number; quota: number; status: string };
  if (round.status !== "closed") err(`Ronde belum ditutup (status: ${round.status})`);

  const result = evaluateElimination({
    round: { ...data.round, status: round.status as "closed" },
    dances: data.dances,
    judges: data.judges.filter((j) => j.active),
    participants: data.participants,
    votes: data.votes,
    resolution,
    manualAdvancing,
  });
  if (!result.canProceed) {
    const failed = result.checks.filter((c) => !c.ok).map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ""}`);
    err(`Eliminasi ditolak: ${failed.join("; ")}`);
  }
  // FINAL: TIDAK ada yang gugur — semua finalis tetap aktif, peringkat dihitung
  // dari Rule 10/11 (skating) di tab Hasil. Bug lama: advancingPreview null ->
  // daftar kosong dikirim -> SEMUA finalis tergugurkan.
  const isFinal = round.type === "Final";
  const advanced = isFinal
    ? data.participants.filter((p) => p.status === "active").map((p) => p.bib)
    : result.advancingPreview ?? [];
  const nextType = isFinal ? null : nextRoundType(round.type);
  const { data: rpcData, error } = await db.rpc("apply_round_result", {
    p_event_id: eventId,
    p_category_id: catId,
    p_round_id: data.round.id,
    p_mode: isFinal ? "advance_all" : "eliminate",
    p_advancing: advanced,
    p_next_type: nextType,
    p_next_quota: nextType ? suggestQuota(nextType, advanced.length) : null,
  });
  throwIfErr(error);
  const res = (rpcData ?? {}) as { advanced?: string[]; eliminated?: string[]; next_round_id?: string | null };
  return { advanced: res.advanced ?? [], eliminated: res.eliminated ?? [], nextRoundId: res.next_round_id ?? null };
}

/**
 * V3.3 LANJUTKAN OTOMATIS tanpa eliminasi: semua peserta AKTIF lolos ke ronde berikutnya.
 * Validasi & pembuatan ronde berikutnya atomik via RPC apply_round_result (mode advance_all).
 */
export async function advanceAllParticipants(
  actor: string,
  eventId: string,
  catId: string,
  data: EliminationContextData
): Promise<{ advanced: string[]; nextRoundId: string | null }> {
  const activeBibs = data.participants.filter((p) => p.status === "active").map((p) => p.bib);
  if (activeBibs.length === 0) err("Tidak ada peserta aktif untuk dilanjutkan");
  const { data: roundRow, error: rErr } = await sb().from("rounds").select("type, index, status").eq("id", data.round.id).single();
  throwIfErr(rErr);
  const round = roundRow as { type: RoundType; index: number; status: string };
  if (round.status !== "closed") err(`Ronde belum ditutup (status: ${round.status})`);
  const nextType = nextRoundType(round.type);
  const { data: rpcData, error } = await sb().rpc("apply_round_result", {
    p_event_id: eventId,
    p_category_id: catId,
    p_round_id: data.round.id,
    p_mode: "advance_all",
    p_advancing: activeBibs,
    p_next_type: nextType,
    p_next_quota: nextType ? suggestQuota(nextType, activeBibs.length) : null,
  });
  throwIfErr(error);
  const res = (rpcData ?? {}) as { advanced?: string[]; next_round_id?: string | null };
  return { advanced: res.advanced ?? activeBibs, nextRoundId: res.next_round_id ?? null };
}

/** Rollback eliminasi oleh operator (server-side atomik). */
export async function rollbackElimination(actor: string, eventId: string, catId: string, roundId: string, roundLabel: string): Promise<void> {
  const { error } = await sb().rpc("rollback_elimination", { p_round: roundId });
  throwIfErr(error);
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
  const id = `${payload.categoryId}__${payload.roundId}`;
  const { error } = await sb().from("published").upsert(
    {
      id,
      event_id: eventId,
      category_id: payload.categoryId,
      category_name: payload.categoryName,
      group_key: payload.groupKey,
      round_id: payload.roundId,
      round_type: payload.roundType,
      rows: payload.rows,
      published_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );
  throwIfErr(error);
}

export async function unpublishResults(actor: string, eventId: string, pubId: string, label: string) {
  const { error } = await sb().from("published").delete().eq("id", pubId);
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// Pengaturan (operator tambahan)
// ---------------------------------------------------------------------------

export async function setOperatorActive(actor: string, eventId: string | null, uid: string, active: boolean) {
  const { error } = await sb().from("admins").update({ active }).eq("uid", uid);
  throwIfErr(error);
}

/** Tambah operator lain berdasarkan email akun yang sudah terdaftar di Supabase Auth. */
export async function addOperatorByEmail(actor: string, email: string): Promise<void> {
  const { error } = await sb().rpc("add_admin_by_email", { p_email: email.trim().toLowerCase() });
  throwIfErr(error);
}

// ---------------------------------------------------------------------------
// Debug & perbaikan (tab Debug): rapikan nomor urut 1..n
// ---------------------------------------------------------------------------

/** Perbaiki nomor urut: kategori 1..n per event, peserta 1..n per kategori. */
export async function repairCounters(actor: string, eventId: string): Promise<{ categories: number; participants: number }> {
  const db = sb();
  const { data: cats, error } = await db.from("categories").select("id, ord, name").eq("event_id", eventId).order("ord");
  throwIfErr(error);
  const catRows = (cats ?? []) as { id: string; ord: number; name: string }[];
  const sortedCats = [...catRows].sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name));
  let changes = 0;
  for (let i = 0; i < sortedCats.length; i++) {
    if (sortedCats[i].ord !== i + 1) {
      const { error: uErr } = await db.from("categories").update({ ord: i + 1 }).eq("id", sortedCats[i].id);
      throwIfErr(uErr);
      changes++;
    }
  }
  let partChanges = 0;
  for (const c of sortedCats) {
    const { data: parts, error: pErr } = await db.from("participants").select("id, ord, bib, name").eq("category_id", c.id).eq("deleted", false);
    throwIfErr(pErr);
    const rows = (parts ?? []) as { id: string; ord: number; bib: string; name: string }[];
    const sorted = [...rows].sort((a, b) => a.ord - b.ord || compareBibs(a.bib, b.bib));
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].ord !== i + 1) {
        const { error: uErr } = await db.from("participants").update({ ord: i + 1 }).eq("id", sorted[i].id);
        throwIfErr(uErr);
        partChanges++;
      }
    }
  }
  return { categories: changes, participants: partChanges };
}

/** ===================== v4.1.0: PANEL JURI ===================== */

export async function addPanel(actor: string, eventId: string, name: string, order: number): Promise<string> {
  if (!name.trim()) err("Nama panel wajib diisi");
  const { data, error } = await sb()
    .from("panels")
    .insert({ event_id: eventId, name: name.trim(), member_ids: [], ord: order })
    .select("id")
    .single();
  throwIfErr(error);
  return String((data as { id: string }).id);
}

export async function updatePanel(
  actor: string,
  eventId: string,
  panelId: string,
  patch: { name?: string; memberIds?: string[]; order?: number }
) {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.memberIds !== undefined) row.member_ids = patch.memberIds;
  if (patch.order !== undefined) row.ord = patch.order;
  const { error } = await sb().from("panels").update(row).eq("id", panelId);
  throwIfErr(error);
}

export async function deletePanel(actor: string, eventId: string, panelId: string) {
  const { error: e1 } = await sb().from("categories").update({ panel_id: null }).eq("panel_id", panelId);
  throwIfErr(e1);
  const { error } = await sb().from("panels").delete().eq("id", panelId);
  throwIfErr(error);
}

export async function assignPanelToCategories(actor: string, eventId: string, panelId: string | null, categoryIds: string[]) {
  if (categoryIds.length === 0) return;
  const { error } = await sb().from("categories").update({ panel_id: panelId }).in("id", categoryIds);
  throwIfErr(error);
}
