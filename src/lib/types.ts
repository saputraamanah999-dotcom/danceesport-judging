import type { Timestamp } from "firebase/firestore";

export type RoundType = "Penyisihan" | "Perempat Final" | "Semi Final" | "Final";
export type RoundStatus = "pending" | "open" | "closed" | "finalized";
export type ParticipantStatus = "active" | "eliminated";
/** Status event sesuai spesifikasi V2: Draft, Persiapan, Berlangsung, Selesai, Dipublikasikan. */
export type EventStatus = "draft" | "persiapan" | "berlangsung" | "selesai" | "publikasi";

export interface EventDoc {
  name: string;
  code: string;
  status: EventStatus;
  activeCategoryId: string | null;
  activeRoundId: string | null;
  pointsTable?: number[];
  /** Info event untuk laporan cetak & layar publik (spesifikasi V2 bagian C & M). */
  date?: string;
  location?: string;
  description?: string;
  /** Mode PIN juri: true = juri wajib memasukkan PIN saat login; false = PIN opsional/matikan. */
  pinRequired?: boolean;
  /**
   * V3.3 Otomatisasi ronde (VISIBLE di tab Ronde & Eliminasi):
   * - autoEliminate: saat ronde closed & semua suara lengkap, eliminasi dieksekusi otomatis
   *   (peserta di bawah kuota — termasuk yang tanpa nilai — langsung ditandai GUGUR).
   * - autoAdvance: saat semua juri selesai mengirim, ronde otomatis ditutup, diolah,
   *   ronde berikutnya dibuat & langsung GO-LIVE (tablet juri otomatis pindah ronde).
   */
  autoEliminate?: boolean;
  autoAdvance?: boolean;
  /** Keputusan seri di garis kuota untuk mode otomatis: "all" = loloskan semua yang seri. */
  autoTieResolution?: "all" | "eliminate";
  createdAt?: Timestamp;
}

export interface JudgeDoc {
  name: string;
  order: number;
  active: boolean;
  lastSeen?: Timestamp;
  online?: boolean;
  /** Kategori yang BOLEH dinilai (daftar id kategori). Array kosong / field tidak ada = semua kategori. */
  allowedCategories?: string[];
  createdAt?: Timestamp;
}

export interface CategoryDoc {
  name: string;
  normalizedName: string;
  groupKey: string;
  order: number;
  dances: string[];
  /** Kategori nonaktif disembunyikan dari pemilihan ronde aktif & tablet juri. */
  active?: boolean;
  /** Nomor baris katalog sumber bila kategori berasal dari impor katalog (pelacakan). */
  sourceLines?: number[];
  createdAt?: Timestamp;
}

/** Master dance per event: events/{eventId}/dances/{code} (spesifikasi V2 bagian E). */
export interface DanceDoc {
  code: string;
  name: string;
  active: boolean;
  order: number;
  custom?: boolean;
}

export interface ParticipantDoc {
  bib: string;
  name: string;
  order: number;
  status: ParticipantStatus;
  eliminatedInRoundId?: string | null;
  eliminatedAt?: Timestamp;
  createdAt?: Timestamp;
}

export interface RoundDoc {
  type: RoundType;
  index: number;
  quota: number;
  status: RoundStatus;
  advancedBibs: string[];
  eliminatedBibs: string[];
  version: number;
  createdAt?: Timestamp;
}

/** Draft pilihan juri (autosave). Id dokumen: {judgeId}_{dance} */
export interface VoteDraftDoc {
  judgeId: string;
  dance: string;
  recall: string[];
  ranking: Record<string, number>;
  updatedAt?: Timestamp;
}

/** Suara terkirim (locked). Id dokumen: {judgeId}_{dance} */
export interface VoteDoc {
  judgeId: string;
  dance: string;
  recall: string[];
  ranking: Record<string, number>;
  submittedAt?: Timestamp;
  locked: boolean;
}

export interface JudgeSessionDoc {
  judgeId: string;
  pin?: string;
  confirmed?: boolean;
  lastSeen?: Timestamp;
  createdAt?: Timestamp;
}

/**
 * Slot sesi juri: events/{eventId}/judgeSlots/{judgeId} -> { uid, at }.
 * HANYA perangkat yang memegang slot yang boleh mengirim nilai (anti-spoofing identitas
 * juri + pengambilalihan sesi yang aman; perangkat lama otomatis terkunci).
 */
export interface JudgeSlotDoc {
  uid: string;
  at?: Timestamp;
}

export interface AuditLogDoc {
  actor: string;
  action: string;
  detail: string;
  before?: unknown;
  after?: unknown;
  createdAt?: Timestamp;
}

export interface PublishedRow {
  place: number | null;
  bib: string;
  name: string;
  value: number;
  points?: number;
  tied?: boolean;
}

export interface PublishedDoc {
  eventName: string;
  categoryId: string;
  categoryName: string;
  groupKey: string | null;
  roundId: string;
  roundType: RoundType;
  rows: PublishedRow[];
  publishedAt?: Timestamp;
}

export type WithId<T> = T & { id: string };

export const ROUND_TYPES: RoundType[] = ["Penyisihan", "Perempat Final", "Semi Final", "Final"];

export const EVENT_STATUSES: { id: EventStatus; label: string }[] = [
  { id: "draft", label: "Draft" },
  { id: "persiapan", label: "Persiapan" },
  { id: "berlangsung", label: "Berlangsung" },
  { id: "selesai", label: "Selesai" },
  { id: "publikasi", label: "Dipublikasikan" },
];

export function eventStatusLabel(s: EventStatus | undefined): string {
  return EVENT_STATUSES.find((x) => x.id === s)?.label ?? (s ?? "-");
}
