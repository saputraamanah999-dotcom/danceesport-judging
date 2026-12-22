export type RoundType = "Penyisihan" | "Perempat Final" | "Semi Final" | "Final";
export type RoundStatus = "pending" | "open" | "closed" | "finalized";
export type ParticipantStatus = "active" | "eliminated";
/** Status event sesuai spesifikasi V2: Draft, Persiapan, Berlangsung, Selesai, Dipublikasikan. */
export type EventStatus = "draft" | "persiapan" | "berlangsung" | "selesai" | "publikasi";

/** Timestamp ringan hasil mapper Supabase (detik sejak epoch). */
export interface TS {
  seconds: number;
}

export interface EventDoc {
  name: string;
  code: string;
  status: EventStatus;
  activeCategoryId: string | null;
  activeRoundId: string | null;
  pointsTable?: number[];
  date?: string;
  location?: string;
  description?: string;
  /** Mode PIN juri: true = juri wajib memasukkan PIN saat login; false = PIN opsional/matikan. */
  pinRequired?: boolean;
  /** V3.3 Otomatisasi ronde: gugur otomatis & lanjutkan otomatis (lihat kartu Otomatisasi). */
  autoEliminate?: boolean;
  autoAdvance?: boolean;
  /** Keputusan seri di garis kuota untuk mode otomatis: "all" = loloskan semua yang seri. */
  autoTieResolution?: "all" | "eliminate";
  /** Teks watermark diagonal pada laporan cetak (kosong = nama event). */
  printWatermark?: string;
  createdAt?: TS;
}

export interface JudgeDoc {
  name: string;
  order: number;
  active: boolean;
  lastSeen?: TS;
  /** Kategori yang BOLEH dinilai (daftar id kategori). Kosong/tidak ada = semua kategori. */
  allowedCategories?: string[];
  createdAt?: TS;
}

export interface PanelDoc {
  name: string;
  memberIds: string[];
  order: number;
  createdAt?: TS;
}

export interface CategoryDoc {
  name: string;
  normalizedName: string;
  groupKey: string;
  order: number;
  /** Panel juri yang ditugaskan utk kategori ini (kosong = aturan per-juri lama). */
  panelId?: string | null;
  dances: string[];
  /** Kategori nonaktif disembunyikan dari pemilihan ronde aktif & tablet juri. */
  active?: boolean;
  /** Nomor baris katalog sumber bila kategori berasal dari impor katalog (pelacakan). */
  sourceLines?: number[];
  createdAt?: TS;
}

/** Master dance per event (spesifikasi V2 bagian E). */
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
  eliminatedAt?: TS;
  createdAt?: TS;
  deleted?: boolean;
  deletedAt?: TS;
}

export interface RoundDoc {
  type: RoundType;
  index: number;
  quota: number;
  status: RoundStatus;
  advancedBibs: string[];
  eliminatedBibs: string[];
  version: number;
  createdAt?: TS;
}

/** Draft pilihan juri (autosave). Id sintesis: {judgeId}_{dance} */
export interface VoteDraftDoc {
  /** v4.1.2: eksplisit — guard anti kebocoran data antar ronde saat ganti ronde. */
  roundId: string;
  judgeId: string;
  dance: string;
  recall: string[];
  ranking: Record<string, number>;
  /** No. dada ditandai RAGU oleh juri (v4.1.0). Tidak ikut terkirim ke votes. */
  doubt?: string[];
  updatedAt?: TS;
}

/** Suara terkirim (locked). */
export interface VoteDoc {
  /** v4.1.2: eksplisit — guard anti kebocoran data antar ronde saat ganti ronde. */
  roundId: string;
  judgeId: string;
  dance: string;
  recall: string[];
  ranking: Record<string, number>;
  submittedAt?: TS;
  locked: boolean;
}

export interface JudgeSessionDoc {
  judgeId: string;
  confirmed?: boolean;
  lastSeen?: TS;
  createdAt?: TS;
}

/** Slot sesi juri: satu nomor juri = satu perangkat aktif (anti-spoofing). */
export interface JudgeSlotDoc {
  uid: string;
  at?: TS;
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
  publishedAt?: TS;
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
