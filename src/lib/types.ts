import type { Timestamp } from "firebase/firestore";

export type RoundType = "Penyisihan" | "Perempat Final" | "Semi Final" | "Final";
export type RoundStatus = "pending" | "open" | "closed" | "finalized";
export type ParticipantStatus = "active" | "eliminated";
export type EventStatus = "persiapan" | "berlangsung" | "selesai";

export interface EventDoc {
  name: string;
  code: string;
  status: EventStatus;
  activeCategoryId: string | null;
  activeRoundId: string | null;
  pointsTable?: number[];
  createdAt?: Timestamp;
}

export interface JudgeDoc {
  name: string;
  order: number;
  active: boolean;
  lastSeen?: Timestamp;
  online?: boolean;
  createdAt?: Timestamp;
}

export interface CategoryDoc {
  name: string;
  normalizedName: string;
  groupKey: string;
  order: number;
  dances: string[];
  createdAt?: Timestamp;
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
