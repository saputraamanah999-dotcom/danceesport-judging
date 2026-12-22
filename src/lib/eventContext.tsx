"use client";

/**
 * Satu sumber data realtime per event — SUPABASE (pengganti Firestore).
 * - Data awal: select() via PostgREST (dijamin RLS).
 * - Realtime: SATU channel postgres_changes per event; setiap perubahan tabel
 *   memicu refetch scope terkait (debounce 150ms) — tanpa polling, tanpa kuota baca harian.
 * - refreshAll() untuk tombol Muat Ulang manual; bump[table] untuk komponen
 *   yang butuh data scope lain (mis. suara ronde terpilih di tab Hasil).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  sb, mapEvent, mapPanel, mapJudge, mapCategory, mapParticipant, mapRound, mapVote, mapDraft,
  mapSession, mapSlot, mapDance, mapPublished, sbErrorText,
} from "./supabase";
import type {
  EventDoc, JudgeDoc, PanelDoc, CategoryDoc, ParticipantDoc, RoundDoc, VoteDoc, VoteDraftDoc,
  JudgeSessionDoc, JudgeSlotDoc, DanceDoc, PublishedDoc, WithId,
} from "./types";

type ParticipantRow = WithId<ParticipantDoc> & { deleted?: boolean; deletedAt?: unknown };
type PubRow = WithId<PublishedDoc>;

export interface EventBundle {
  event: WithId<EventDoc> | null;
  eventLoading: boolean;
  judges: WithId<JudgeDoc>[];
  panels: WithId<PanelDoc>[];
  categories: WithId<CategoryDoc>[];
  participants: WithId<ParticipantDoc>[];
  participantsTrash: ParticipantRow[];
  rounds: WithId<RoundDoc>[];
  votes: WithId<VoteDoc>[];
  drafts: WithId<VoteDraftDoc>[];
  sessions: WithId<JudgeSessionDoc>[];
  /** Slot sesi juri (hanya scope judge: slot milik nomor juri ini). */
  judgeSlot: WithId<JudgeSlotDoc> | null;
  /** Master dance per event (urut). */
  eventDances: WithId<DanceDoc>[];
  /** Hasil yang dipublikasikan (scope operator). */
  published: PubRow[];
  activeCategory: WithId<CategoryDoc> | null;
  activeRound: WithId<RoundDoc> | null;
  loading: boolean;
  /** Pesan error koneksi/data — null bila sehat. */
  connError: string | null;
  /** Penghitung perubahan realtime per tabel (untuk refetch lokal komponen). */
  bump: Record<string, number>;
  refreshAll: () => Promise<void>;
  /** Muat ulang suara+draft untuk (kategori, ronde) tertentu — dipakai tab Hasil. */
  refreshRoundData: (catId: string, roundId: string) => Promise<void>;
}

interface Ctx extends EventBundle {
  eventId: string;
  scope: "operator" | "judge";
  judgeId: string | null;
  /** UID auth perangkat ini (anonim untuk juri, email untuk operator). */
  uid: string | null;
}

const EventDataCtx = createContext<Ctx | null>(null);

export function useEventData(): Ctx {
  const v = useContext(EventDataCtx);
  if (!v) throw new Error("useEventData harus dipakai di dalam EventProvider");
  return v;
}

const DB_TABLES = ["events", "judges", "panels", "categories", "participants", "rounds", "votes", "drafts", "judge_sessions", "judge_slots", "dances", "published"] as const;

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
  const client = sb();
  const [event, setEvent] = useState<WithId<EventDoc> | null>(null);
  const [eventLoading, setEventLoading] = useState(true);
  const [judges, setJudges] = useState<WithId<JudgeDoc>[]>([]);
  const [panels, setPanels] = useState<WithId<PanelDoc>[]>([]);
  const [categories, setCategories] = useState<WithId<CategoryDoc>[]>([]);
  const [participants, setParticipants] = useState<WithId<ParticipantDoc>[]>([]);
  const [participantsTrash, setParticipantsTrash] = useState<ParticipantRow[]>([]);
  const [rounds, setRounds] = useState<WithId<RoundDoc>[]>([]);
  const [votes, setVotes] = useState<WithId<VoteDoc>[]>([]);
  const [drafts, setDrafts] = useState<WithId<VoteDraftDoc>[]>([]);
  const [sessions, setSessions] = useState<WithId<JudgeSessionDoc>[]>([]);
  const [judgeSlot, setJudgeSlot] = useState<WithId<JudgeSlotDoc> | null>(null);
  const [eventDances, setEventDances] = useState<WithId<DanceDoc>[]>([]);
  const [published, setPublished] = useState<PubRow[]>([]);
  const [connError, setConnError] = useState<string | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [bump, setBump] = useState<Record<string, number>>({});

  const activeCategoryId = event?.activeCategoryId ?? null;
  const activeRoundId = event?.activeRoundId ?? null;
  const catRef = useRef<string | null>(null);
  const roundRef = useRef<string | null>(null);
  catRef.current = activeCategoryId;
  roundRef.current = activeRoundId;
  const scopeJudge = scope === "judge" && !!judgeId;

  const fail = useCallback((e: { message?: string } | null) => {
    setConnError(sbErrorText(e));
  }, []);

  // ---------------- fetchers ----------------
  const fetchEvent = useCallback(async () => {
    const { data, error } = await client.from("events").select("*").eq("id", eventId).maybeSingle();
    if (error) return fail(error);
    setEvent(data ? (mapEvent(data) as WithId<EventDoc>) : null);
    setEventLoading(false);
    setConnError(null);
  }, [client, eventId, fail]);

  const fetchJudges = useCallback(async () => {
    const { data, error } = await client.from("judges").select("*").eq("event_id", eventId).order("ord");
    if (error) return fail(error);
    setJudges((data ?? []).map(mapJudge) as WithId<JudgeDoc>[]);
  }, [client, eventId, fail]);

  const fetchPanels = useCallback(async () => {
    const { data, error } = await client.from("panels").select("*").eq("event_id", eventId).order("ord");
    if (error) return fail(error);
    setPanels((data ?? []).map(mapPanel) as WithId<PanelDoc>[]);
  }, [client, eventId, fail]);

  const fetchCategories = useCallback(async () => {
    const { data, error } = await client.from("categories").select("*").eq("event_id", eventId).order("ord");
    if (error) return fail(error);
    setCategories((data ?? []).map(mapCategory) as WithId<CategoryDoc>[]);
  }, [client, eventId, fail]);

  const fetchDances = useCallback(async () => {
    const { data, error } = await client.from("dances").select("*").eq("event_id", eventId).order("ord");
    if (error) return fail(error);
    setEventDances((data ?? []).map(mapDance) as WithId<DanceDoc>[]);
  }, [client, eventId, fail]);

  const fetchParticipants = useCallback(async () => {
    const catId = catRef.current;
    if (!catId) {
      setParticipants([]);
      setParticipantsTrash([]);
      return;
    }
    const [live, trash] = await Promise.all([
      client.from("participants").select("*").eq("category_id", catId).eq("deleted", false).order("ord"),
      client.from("participants").select("*").eq("category_id", catId).eq("deleted", true),
    ]);
    if (live.error) return fail(live.error);
    setParticipants((live.data ?? []).map(mapParticipant) as WithId<ParticipantDoc>[]);
    if (scope === "operator") {
      if (trash.error) return fail(trash.error);
      setParticipantsTrash((trash.data ?? []).map((r) => mapParticipant(r)) as ParticipantRow[]);
    }
  }, [client, fail, scope]);

  const fetchRounds = useCallback(async () => {
    const catId = catRef.current;
    if (!catId) {
      setRounds([]);
      return;
    }
    const { data, error } = await client.from("rounds").select("*").eq("category_id", catId).order("index");
    if (error) return fail(error);
    setRounds((data ?? []).map(mapRound) as WithId<RoundDoc>[]);
  }, [client, fail]);

  const fetchVotes = useCallback(async () => {
    const catId = catRef.current;
    const roundId = roundRef.current;
    if (!catId || !roundId) {
      setVotes([]);
      return;
    }
    let q = client.from("votes").select("*").eq("category_id", catId).eq("round_id", roundId);
    if (scopeJudge && judgeId) q = q.eq("judge_id", judgeId);
    const { data, error } = await q;
    if (error) return fail(error);
    setVotes((data ?? []).map(mapVote) as WithId<VoteDoc>[]);
  }, [client, fail, scopeJudge, judgeId]);

  const fetchDrafts = useCallback(async () => {
    const catId = catRef.current;
    const roundId = roundRef.current;
    if (!catId || !roundId) {
      setDrafts([]);
      return;
    }
    let q = client.from("drafts").select("*").eq("category_id", catId).eq("round_id", roundId);
    if (scopeJudge && judgeId) q = q.eq("judge_id", judgeId);
    const { data, error } = await q;
    if (error) return fail(error);
    setDrafts((data ?? []).map(mapDraft) as WithId<VoteDraftDoc>[]);
  }, [client, fail, scopeJudge, judgeId]);

  const fetchSessions = useCallback(async () => {
    let q = client.from("judge_sessions").select("*").eq("event_id", eventId);
    if (scopeJudge) q = q.eq("judge_id", judgeId ?? "");
    const { data, error } = await q;
    if (error) return fail(error);
    setSessions((data ?? []).map(mapSession) as WithId<JudgeSessionDoc>[]);
  }, [client, eventId, fail, scopeJudge, judgeId]);

  const fetchSlot = useCallback(async () => {
    if (!scopeJudge || !judgeId) {
      setJudgeSlot(null);
      return;
    }
    const { data, error } = await client.from("judge_slots").select("*").eq("event_id", eventId).eq("judge_id", judgeId).maybeSingle();
    if (error) return fail(error);
    setJudgeSlot(data ? (mapSlot(data) as WithId<JudgeSlotDoc>) : null);
  }, [client, eventId, fail, scopeJudge, judgeId]);

  const fetchPublished = useCallback(async () => {
    if (scope !== "operator") return;
    const { data, error } = await client.from("published").select("*").eq("event_id", eventId);
    if (error) return fail(error);
    setPublished((data ?? []).map(mapPublished) as PubRow[]);
  }, [client, eventId, fail, scope]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      fetchEvent(), fetchJudges(), fetchPanels(), fetchCategories(), fetchDances(),
      fetchParticipants(), fetchRounds(), fetchVotes(), fetchDrafts(),
      fetchSessions(), fetchSlot(), fetchPublished(),
    ]);
  }, [fetchEvent, fetchJudges, fetchPanels, fetchCategories, fetchDances, fetchParticipants, fetchRounds, fetchVotes, fetchDrafts, fetchSessions, fetchSlot, fetchPublished]);

  const refreshRoundData = useCallback(async (catId: string, roundId: string) => {
    const prevCat = catRef.current;
    const prevRound = roundRef.current;
    catRef.current = catId;
    roundRef.current = roundId;
    try {
      const [v, d] = await Promise.all([
        client.from("votes").select("*").eq("category_id", catId).eq("round_id", roundId),
        client.from("drafts").select("*").eq("category_id", catId).eq("round_id", roundId),
      ]);
      if (v.error) return fail(v.error);
      if (d.error) return fail(d.error);
      setVotes((v.data ?? []).map(mapVote) as WithId<VoteDoc>[]);
      setDrafts((d.data ?? []).map(mapDraft) as WithId<VoteDraftDoc>[]);
    } finally {
      catRef.current = prevCat;
      roundRef.current = prevRound;
    }
  }, [client, fail]);

  // ---------------- UID auth (untuk deteksi pengambilalihan sesi) ----------------
  useEffect(() => {
    if (!isClientSafe()) return;
    client.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    const { data: sub } = client.auth.onAuthStateChange(() => {
      client.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    });
    return () => sub.subscription.unsubscribe();
  }, [client]);

  // ---------------- muat awal + realtime ----------------
  useEffect(() => {
    void refreshAll();
    // Channel realtime: satu per event
    const channel = client.channel(`db:${eventId}:${scope}:${judgeId ?? ""}`);
    const timers: Record<string, ReturnType<typeof setTimeout>> = {};
    const schedule = (table: string) => {
      setBump((b) => ({ ...b, [table]: (b[table] ?? 0) + 1 }));
      if (timers[table]) clearTimeout(timers[table]);
      timers[table] = setTimeout(() => {
        if (table === "events") void fetchEvent();
        else if (table === "judges") void fetchJudges();
        else if (table === "categories") void fetchCategories();
        else if (table === "dances") void fetchDances();
        else if (table === "participants") void fetchParticipants();
        else if (table === "rounds") void fetchRounds();
        else if (table === "votes") void fetchVotes();
        else if (table === "drafts") void fetchDrafts();
        else if (table === "judge_sessions") void fetchSessions();
        else if (table === "judge_slots") void fetchSlot();
        else if (table === "published") void fetchPublished();
      }, 150);
    };
    for (const t of DB_TABLES) {
      const filter = t === "events" ? `id=eq.${eventId}` : `event_id=eq.${eventId}`;
      channel.on("postgres_changes" as const, { event: "*" as const, schema: "public", table: t, filter }, () => schedule(t));
    }
    channel.subscribe((status: string) => {
      if (status === "SUBSCRIBED") setConnError(null);
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setConnError("Koneksi realtime terputus — mencoba menyambung ulang otomatis…");
    });
    return () => {
      Object.values(timers).forEach(clearTimeout);
      void client.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, scope, judgeId]);

  // Ronde/kategori aktif berganti -> muat ulang data scope baru.
  // v4.1.2: KOSONGKAN votes/drafts DULU — tanpa ini, data ronde lama masih di state
  // sesaat (fetch asinkron) dan layar juri bisa mengadopsi pilihan ronde sebelumnya
  // (bug "8/6 dipilih" saat masuk ronde berikutnya).
  useEffect(() => {
    setVotes([]);
    setDrafts([]);
    void fetchParticipants();
    void fetchRounds();
    void fetchVotes();
    void fetchDrafts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId, activeRoundId]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === activeCategoryId) ?? null,
    [categories, activeCategoryId]
  );
  const activeRound = useMemo(
    () => rounds.find((r) => r.id === activeRoundId) ?? null,
    [rounds, activeRoundId]
  );

  const value: Ctx = useMemo(
    () => ({
      eventId, scope, judgeId, uid,
      event, eventLoading,
      judges, panels, categories, participants, participantsTrash, rounds, votes, drafts,
      sessions, judgeSlot, eventDances, published,
      activeCategory, activeRound,
      loading: eventLoading && !connError,
      connError,
      bump,
      refreshAll,
      refreshRoundData,
    }),
    [eventId, scope, judgeId, uid, event, eventLoading, judges, panels, categories, participants,
      participantsTrash, rounds, votes, drafts, sessions, judgeSlot, eventDances, published,
      activeCategory, activeRound, connError, bump, refreshAll, refreshRoundData]
  );

  return <EventDataCtx.Provider value={value}>{children}</EventDataCtx.Provider>;
}

function isClientSafe(): boolean {
  return typeof window !== "undefined";
}
