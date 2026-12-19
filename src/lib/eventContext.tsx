"use client";

/**
 * Satu sumber data realtime per event - onSnapshot per collection (satu listener
 * per collection pada satu waktu), dibagikan ke seluruh UI lewat context.
 * Tidak ada polling, tidak ada satu dokumen state raksasa.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { collection, doc, limit, orderBy, query, where } from "firebase/firestore";
import { getDb, isClient } from "./firebase";
import { useLiveDoc, useLiveQuery } from "./useLiveQuery";
import type {
  EventDoc,
  JudgeDoc,
  CategoryDoc,
  ParticipantDoc,
  RoundDoc,
  VoteDoc,
  VoteDraftDoc,
  JudgeSessionDoc,
  JudgeSlotDoc,
  DanceDoc,
  AuditLogDoc,
  WithId,
} from "./types";

export interface EventBundle {
  event: WithId<EventDoc> | null;
  eventLoading: boolean;
  judges: WithId<JudgeDoc>[];
  categories: WithId<CategoryDoc>[];
  participants: WithId<ParticipantDoc>[];
  rounds: WithId<RoundDoc>[];
  votes: WithId<VoteDoc>[];
  drafts: WithId<VoteDraftDoc>[];
  sessions: WithId<JudgeSessionDoc>[];
  /** Slot sesi juri (hanya scope judge: slot milik juri ini). */
  judgeSlot: WithId<JudgeSlotDoc> | null;
  /** Master dance per event (urut). */
  eventDances: WithId<DanceDoc>[];
  auditLogs: WithId<AuditLogDoc>[];
  activeCategory: WithId<CategoryDoc> | null;
  activeRound: WithId<RoundDoc> | null;
  loading: boolean;
  /** Pesan error listener pertama (mis. kuota harian Firebase habis) - null bila sehat. */
  connError: string | null;
}

interface Ctx extends EventBundle {
  eventId: string;
  scope: "operator" | "judge";
  judgeId: string | null;
}

const EventDataCtx = createContext<Ctx | null>(null);

export function useEventData(): Ctx {
  const v = useContext(EventDataCtx);
  if (!v) throw new Error("useEventData harus dipakai di dalam EventProvider");
  return v;
}

export function EventProvider({
  eventId,
  scope,
  judgeId = null,
  children,
}: {
  eventId: string;
  scope: "operator" | "judge";
  judgeId?: string | null;
  children: ReactNode;
}) {
  const eventRef = useMemo(
    () => (eventId && isClient ? doc(getDb(), "events", eventId) : null),
    [eventId]
  );
  const ev = useLiveDoc<EventDoc>(eventRef);

  const activeCategoryId = ev.data?.activeCategoryId ?? null;
  const activeRoundId = ev.data?.activeRoundId ?? null;

  const judgesQ = useMemo(
    () => (eventId && isClient ? query(collection(getDb(), "events", eventId, "judges"), orderBy("order")) : null),
    [eventId]
  );
  const categoriesQ = useMemo(
    () => (eventId && isClient ? query(collection(getDb(), "events", eventId, "categories"), orderBy("order")) : null),
    [eventId]
  );
  const participantsQ = useMemo(
    () =>
      eventId && activeCategoryId && isClient
        ? query(collection(getDb(), "events", eventId, "categories", activeCategoryId, "participants"), orderBy("order"))
        : null,
    [eventId, activeCategoryId]
  );
  const roundsQ = useMemo(
    () =>
      eventId && activeCategoryId && isClient
        ? query(collection(getDb(), "events", eventId, "categories", activeCategoryId, "rounds"), orderBy("index"))
        : null,
    [eventId, activeCategoryId]
  );
  const votesQ = useMemo(() => {
    if (!eventId || !activeRoundId || !isClient) return null;
    const base = collection(getDb(), "events", eventId, "categories", activeCategoryId!, "rounds", activeRoundId!, "votes");
    return scope === "judge" && judgeId ? query(base, where("judgeId", "==", judgeId)) : base;
  }, [eventId, activeRoundId, scope, judgeId]);
  const draftsQ = useMemo(() => {
    if (!eventId || !activeRoundId || !isClient) return null;
    const base = collection(getDb(), "events", eventId, "categories", activeCategoryId!, "rounds", activeRoundId!, "drafts");
    return scope === "judge" && judgeId ? query(base, where("judgeId", "==", judgeId)) : base;
  }, [eventId, activeCategoryId, activeRoundId, scope, judgeId]);
  const sessionsQ = useMemo(
    () => (scope === "operator" && eventId && isClient ? collection(getDb(), "events", eventId, "judgeSessions") : null),
    [scope, eventId]
  );
  // Slot sesi juri (scope judge): deteksi pengambilalihan sesi dari perangkat lain
  const slotQ = useMemo(
    () => (scope === "judge" && judgeId && eventId && isClient ? doc(getDb(), "events", eventId, "judgeSlots", judgeId) : null),
    [scope, judgeId, eventId]
  );
  const slotLQ = useLiveDoc<JudgeSlotDoc>(slotQ);
  // Master dance per event
  const dancesQ = useMemo(
    () => (eventId && isClient ? query(collection(getDb(), "events", eventId, "dances"), orderBy("order")) : null),
    [eventId]
  );
  const auditQ = useMemo(
    () =>
      scope === "operator" && eventId && isClient
        ? query(collection(getDb(), "events", eventId, "auditLogs"), orderBy("createdAt", "desc"), limit(25))
        : null,
    [scope, eventId]
  );

  const judges = useLiveQuery<JudgeDoc>(judgesQ);
  const categories = useLiveQuery<CategoryDoc>(categoriesQ);
  const participants = useLiveQuery<ParticipantDoc>(participantsQ);
  const rounds = useLiveQuery<RoundDoc>(roundsQ);
  const votes = useLiveQuery<VoteDoc>(votesQ);
  const drafts = useLiveQuery<VoteDraftDoc>(draftsQ);
  const sessions = useLiveQuery<JudgeSessionDoc>(sessionsQ);
  const eventDances = useLiveQuery<DanceDoc>(dancesQ);
  const auditLogs = useLiveQuery<AuditLogDoc>(auditQ);

  const activeCategory = categories.data.find((c) => c.id === activeCategoryId) ?? null;
  const activeRound = rounds.data.find((r) => r.id === activeRoundId) ?? null;

  const value: Ctx = useMemo(
    () => ({
      eventId,
      scope,
      judgeId,
      event: ev.data,
      eventLoading: ev.loading,
      judges: judges.data,
      categories: categories.data,
      participants: participants.data,
      rounds: rounds.data,
      votes: votes.data,
      drafts: drafts.data,
      sessions: sessions.data,
      judgeSlot: slotLQ.data,
      eventDances: eventDances.data,
      auditLogs: auditLogs.data,
      activeCategory,
      activeRound,
      loading: ev.loading || judges.loading || categories.loading,
      connError:
        ev.error?.message ?? judges.error?.message ?? categories.error?.message ?? participants.error?.message ??
        rounds.error?.message ?? votes.error?.message ?? drafts.error?.message ?? eventDances.error?.message ?? null,
    }),
    [
      eventId, scope, judgeId, ev, judges, categories, participants, rounds, votes, drafts, sessions, slotLQ, eventDances, auditLogs,
      activeCategory, activeRound,
    ]
  );

  return <EventDataCtx.Provider value={value}>{children}</EventDataCtx.Provider>;
}
