/**
 * Klien Supabase (pengganti Firebase) — v4.0.
 * - API key PUBLISHABLE saja yang dipakai di browser (aman dibundel; keamanan oleh RLS).
 * - SECRET KEY TIDAK PERNAH masuk kode/git — hanya untuk Vercel env bila kelak perlu.
 * - Realtime: postgres_changes (1 channel per event) — data selalu sinkron tanpa polling.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const supabaseConfig = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL || "https://kuczshmyijvxinjgtnvy.supabase.co",
  anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_QfKuWqkCm3WKh9DRreGcnQ_fcm5my_l",
};

export const isClient = typeof window !== "undefined";

let _db: SupabaseClient | null = null;

/**
 * Kunci model aplikasi memakai camelCase (pointsTable, pinRequired, ...) sedangkan
 * kolom Postgres snake_case (points_table, pin_required, ...). Semua write
 * (insert/update/upsert) dipetakan OTOMATIS di sini, jadi pemanggil boleh
 * memakai nama model apa pun dan salah ketik kolom tidak mungkin terjadi lagi.
 */
const snakeKey = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Alias kunci model -> kolom Postgres yang tidak bisa disimpulkan dari camelCase. */
const KEY_ALIASES: Record<string, string> = { order: "ord" };

function toDbRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = KEY_ALIASES[k] ?? snakeKey(k);
    // Kolom tipe DATE tidak menerima string kosong
    out[key] = key === "date" && v === "" ? null : v;
  }
  return out;
}

function mapWriteArgs(args: unknown[]): unknown[] {
  if (args.length === 0) return args;
  const [first, ...rest] = args as [unknown, ...unknown[]];
  if (first === null || first === undefined || typeof first !== "object") return args;
  const mapped = Array.isArray(first)
    ? first.map((x) => (x && typeof x === "object" && !Array.isArray(x) ? toDbRow(x as Record<string, unknown>) : x))
    : toDbRow(first as Record<string, unknown>);
  return [mapped, ...rest];
}

export function sb(): SupabaseClient {
  if (_db) return _db;
  const raw = createClient(supabaseConfig.url, supabaseConfig.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
    realtime: { params: { eventsPerSecond: 20 } },
  });
  // Bungkus .from(): insert/update/upsert memetakan payload ke snake_case dulu.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawAny = raw as any;
  const origFrom = rawAny.from.bind(raw);
  rawAny.from = (table: string) => {
    const b = origFrom(table);
    for (const m of ["insert", "update", "upsert"] as const) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const orig = b[m].bind(b) as any;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      b[m] = (...a: any[]) => orig(...mapWriteArgs(a));
    }
    return b;
  };
  _db = raw as SupabaseClient;
  return _db;
}

// ---------------------------------------------------------------------------
// Timestamp ringan (menggantikan firebase Timestamp): { seconds }
// ---------------------------------------------------------------------------

export interface TS {
  seconds: number;
}

export function toTs(value: unknown): TS | undefined {
  if (!value) return undefined;
  const d = new Date(String(value));
  const ms = Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
  return { seconds: Math.floor(ms / 1000) };
}

// ---------------------------------------------------------------------------
// Mapper baris Postgres -> dokumen bentuk lama (komponen tak perlu berubah besar)
// ---------------------------------------------------------------------------

interface Row {
  [k: string]: unknown;
}

export function mapEvent(r: Row) {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    code: String(r.code ?? ""),
    status: (r.status ?? "persiapan") as string,
    activeCategoryId: (r.active_category_id as string | null) ?? null,
    activeRoundId: (r.active_round_id as string | null) ?? null,
    pointsTable: (r.points_table as number[] | null) ?? undefined,
    printWatermark: (r.watermark_text as string | null) ?? undefined,
    date: (r.date as string | null) ?? undefined,
    location: (r.location as string | null) ?? undefined,
    description: (r.description as string | null) ?? undefined,
    pinRequired: r.pin_required === true,
    autoEliminate: r.auto_eliminate === true,
    autoAdvance: r.auto_advance === true,
    autoTieResolution: (r.auto_tie_resolution as "all" | "eliminate" | null) ?? undefined,
    createdAt: toTs(r.created_at),
  };
}

export function mapJudge(r: Row) {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    order: Number(r.ord ?? 0),
    active: r.active !== false,
    allowedCategories: (r.allowed_categories as string[] | null) ?? undefined,
    lastSeen: toTs(r.last_seen),
    createdAt: toTs(r.created_at),
  };
}

export function mapCategory(r: Row) {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    normalizedName: String(r.normalized_name ?? ""),
    groupKey: String(r.group_key ?? ""),
    order: Number(r.ord ?? 0),
    dances: (r.dances as string[] | null) ?? [],
    active: r.active !== false,
    sourceLines: (r.source_lines as number[] | null) ?? undefined,
    panelId: (r.panel_id as string | null) ?? null,
    createdAt: toTs(r.created_at),
  };
}

export function mapParticipant(r: Row) {
  return {
    id: String(r.id),
    bib: String(r.bib ?? ""),
    name: String(r.name ?? ""),
    order: Number(r.ord ?? 0),
    status: (r.status === "eliminated" ? "eliminated" : "active") as "active" | "eliminated",
    eliminatedInRoundId: (r.eliminated_in_round_id as string | null) ?? undefined,
    eliminatedAt: toTs(r.eliminated_at),
    createdAt: toTs(r.created_at),
    deleted: r.deleted === true,
    deletedAt: toTs(r.deleted_at),
  };
}

export function mapPanel(r: Row) {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    memberIds: (r.member_ids as string[] | null) ?? [],
    order: Number(r.ord ?? 0),
    createdAt: toTs(r.created_at),
  };
}

export function mapRound(r: Row) {
  return {
    id: String(r.id),
    type: (r.type ?? "Penyisihan") as string,
    index: Number(r.index ?? 0),
    quota: Number(r.quota ?? 0),
    status: (r.status ?? "pending") as string,
    advancedBibs: (r.advanced_bibs as string[] | null) ?? [],
    eliminatedBibs: (r.eliminated_bibs as string[] | null) ?? [],
    version: Number(r.version ?? 0),
    createdAt: toTs(r.created_at),
  };
}

export function mapVote(r: Row) {
  return {
    id: String(r.id),
    roundId: String(r.round_id ?? ""),
    judgeId: String(r.judge_id ?? ""),
    dance: String(r.dance ?? ""),
    recall: (r.recall as string[] | null) ?? [],
    ranking: (r.ranking as Record<string, number> | null) ?? {},
    submittedAt: toTs(r.submitted_at),
    locked: r.locked === true,
  };
}

export function mapDraft(r: Row): { id: string; roundId: string; judgeId: string; dance: string; recall: string[]; ranking: Record<string, number>; doubt: string[]; updatedAt?: TS } {
  const judgeId = String(r.judge_id ?? "");
  const dance = String(r.dance ?? "");
  return {
    id: `${judgeId}_${dance}`,
    roundId: String(r.round_id ?? ""),
    judgeId,
    dance,
    recall: (r.recall as string[] | null) ?? [],
    ranking: (r.ranking as Record<string, number> | null) ?? {},
    doubt: (r.doubt as string[] | null) ?? [],
    updatedAt: toTs(r.updated_at),
  };
}

export function mapSession(r: Row) {
  return {
    id: String(r.uid),
    judgeId: String(r.judge_id ?? ""),
    confirmed: r.confirmed === true,
    lastSeen: toTs(r.last_seen),
    createdAt: toTs(r.created_at),
  };
}

export function mapSlot(r: Row) {
  return {
    id: String(r.judge_id ?? r.id),
    uid: String(r.uid ?? ""),
    at: toTs(r.at),
  };
}

export function mapDance(r: Row) {
  return {
    id: String(r.code ?? r.id),
    code: String(r.code ?? ""),
    name: String(r.name ?? ""),
    active: r.active !== false,
    order: Number(r.ord ?? 0),
    custom: r.custom === true,
  };
}

export function mapPublished(r: Row) {
  return {
    id: String(r.id),
    eventName: String(r.event_name ?? ""),
    categoryId: String(r.category_id ?? ""),
    categoryName: String(r.category_name ?? ""),
    groupKey: (r.group_key as string | null) ?? null,
    roundId: String(r.round_id ?? ""),
    roundType: (r.round_type ?? "Penyisihan") as import("./types").RoundType,
    rows: (r.rows as { place: number | null; bib: string; name: string; value: number; points?: number; tied?: boolean }[] | null) ?? [],
    publishedAt: toTs(r.published_at),
  };
}

/** Pesan error PostgREST/Supabase dalam bahasa manusia. */
export function sbErrorText(e: { message?: string; code?: string; details?: string; hint?: string } | null): string {
  if (!e) return "Kesalahan tak diketahui";
  const msg = e.message ?? "";
  const code = e.code ?? "";
  if (/PGRST204|Could not find the .* column/i.test(msg + code)) {
    return "Nama kolom tidak cocok dengan database (versi aplikasi lama). Tarik-turun untuk memuat versi baru, lalu coba lagi.";
  }
  if (/relation .* does not exist|PGRST205/i.test(msg + code)) {
    return "Tabel database belum terbaca. Bila SQL setup sudah dijalankan: cache API Supabase belum segar — tunggu ±1 menit lalu tekan Muat Ulang / coba lagi. Bila belum: jalankan supabase_setup.sql di Dashboard → SQL Editor (lihat tab Debug)."
  }
  if (/Failed to fetch|fetch failed|network/i.test(msg)) {
    return "Koneksi internet bermasalah atau Supabase tidak terjangkau. Coba lagi sebentar.";
  }
  if (/JWT|api key|invalid key/i.test(msg)) {
    return "Kunci API Supabase tidak valid — periksa NEXT_PUBLIC_SUPABASE_ANON_KEY / konfigurasi.";
  }
  return msg || code || "Kesalahan Supabase tak terduga";
}
