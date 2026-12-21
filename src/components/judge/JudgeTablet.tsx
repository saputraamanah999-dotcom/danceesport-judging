"use client";

/**
 * Tablet Juri — tahan banting.
 * Autosave per ketukan (debounce ~300 ms) + cadangan IndexedDB, pemulihan otomatis,
 * indikator simpan, kirim yang mengunci suara, multi-dance, wake lock, layar penuh.
 * V2: deteksi pengambilalihan sesi (judgeSlots), master dance per event (hanya dance
 * aktif), dan pembatasan kategori tugas juri (operator menentukan kategori per juri).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isClient } from "@/lib/supabase";
import { EventProvider, useEventData } from "@/lib/eventContext";
import { backupDraft, clearBackup, restoreDraft, saveDraft, submitVote, heartbeat, endSession, judgeAllowedCategories, type DraftData } from "@/lib/judgeActions";
import { friendlyError } from "@/lib/errors";
import { useToast } from "@/components/Toast";
import { useModal } from "@/components/Modal";
import { useFullscreen, useWakeLock } from "@/hooks/useWakeLock";
import { compareParticipants } from "@/lib/normalize";
import { applyRankPick, removeRankAt, dragRankTo } from "@/lib/rankSwap";
import type { JudgeDoc, WithId } from "@/lib/types";

interface Props {
  eventId: string;
  judgeId: string;
  judgeName: string;
}

export default function JudgeTablet({ eventId, judgeId, judgeName }: Props) {
  return (
    <EventProvider eventId={eventId} scope="judge" judgeId={judgeId}>
      <JudgeTabletInner eventId={eventId} judgeId={judgeId} judgeName={judgeName} />
    </EventProvider>
  );
}

function JudgeTabletInner({ eventId, judgeId, judgeName }: Props) {
  const { event, categories, participants, rounds, votes, drafts, activeCategory, activeRound, eventLoading, judges, judgeSlot, eventDances, connError, sessions, uid, refreshAll } = useEventData();
  const toast = useToast();
  const modal = useModal();
  const { active: wakeActive, toggle: toggleWake } = useWakeLock();
  const { active: fsActive, toggle: toggleFs } = useFullscreen();

  // UID anonim perangkat ini dari provider Supabase + sesi milik perangkat ini
  // ---- Pengambilalihan sesi: perangkat lain memegang slot nomor juri ini ----
  const takenOver = !!(judgeSlot && uid && judgeSlot.uid && judgeSlot.uid !== uid);
  const mySession = useMemo(() => sessions.find((x) => x.id === uid) ?? null, [sessions, uid]);
  const needConfirm = !takenOver && mySession ? mySession.confirmed !== true : false;

  // ---- Kategori tugas juri (operator mengatur per juri; kosong = semua) ----
  const myJudge: WithId<JudgeDoc> | undefined = judges.find((j) => j.id === judgeId);
  const allowedCats = judgeAllowedCategories(myJudge ?? null);
  const notMyCategory = !!(activeCategory && allowedCats && !allowedCats.includes(activeCategory.id));

  // Master dance per event: hanya dance AKTIF yang tampil; fallback ke dance kategori
  const activeDanceCodes = useMemo(() => {
    if (eventDances.length > 0) {
      const set = new Set(eventDances.filter((d) => d.active !== false).map((d) => d.code));
      const filtered = (activeCategory?.dances ?? []).filter((d) => set.has(d));
      return filtered.length > 0 ? filtered : activeCategory?.dances ?? [];
    }
    return activeCategory?.dances ?? [];
  }, [eventDances, activeCategory]);

  const dances = activeDanceCodes;
  const [dance, setDance] = useState<string>("");
  const [showNames, setShowNames] = useState(true);
  const [recall, setRecall] = useState<Set<string>>(new Set());
  const [ranking, setRanking] = useState<Record<string, number>>({});
  const [restoredMsg, setRestoredMsg] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error">("idle");

  const dirtyRef = useRef(false);
  const appliedRemoteRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const roundId = activeRound?.id ?? null;
  const isFinal = activeRound?.type === "Final";
  const quota = activeRound?.quota ?? 0;
  // Hanya peserta AKTIF yang dinilai (yang gugur disembunyikan — sama dengan perhitungan operator)
  const sortedParts = useMemo(
    () => participants.filter((p) => p.status === "active").sort(compareParticipants),
    [participants]
  );
  const vote = votes.find((v) => v.dance === dance);
  const locked = !!vote?.locked;
  const remoteDraft = drafts.find((d) => d.id === `${judgeId}_${dance}`);

  // Pilih dansa default: yang belum terkirim pertama
  useEffect(() => {
    if (dances.length === 0) return;
    if (!dances.includes(dance)) {
      const firstUnsent = dances.find((d) => !votes.some((v) => v.dance === d && v.locked)) ?? dances[0];
      setDance(firstUnsent);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dances.join(",")]);

  // Inisialisasi seleksi saat ronde/dansa berganti: MULAI DARI KOSONG (V3.2 —
  // pilihan dansa sebelumnya TIDAK boleh terbawa/tercentang otomatis), lalu
  // pulihkan draft dansa INI dari IndexedDB bila ada; dansa terkirim menampilkan
  // isi suara terkuncinya.
  useEffect(() => {
    dirtyRef.current = false;
    appliedRemoteRef.current = 0;
    setRestoredMsg(null);
    setRecall(new Set());
    setRanking({});
    if (!roundId || !dance || !judgeId || !isClient) return;
    const lockedVote = votes.find((v) => v.dance === dance && v.locked);
    if (lockedVote) {
      // dansa ini sudah terkirim: tampilkan isi suara terkunci (hanya baca)
      setRecall(new Set(lockedVote.recall ?? []));
      setRanking(lockedVote.ranking ?? {});
      return;
    }
    let alive = true;
    (async () => {
      const local = await restoreDraft(eventId, roundId, judgeId, dance);
      if (!alive) return;
      const hasRemote = votes.some((v) => v.dance === dance) || drafts.some((d) => d.id === `${judgeId}_${dance}`);
      if (local && !hasRemote) {
        const count = isFinal ? Object.keys(local.ranking ?? {}).length : (local.recall ?? []).length;
        setRestoredMsg(`Dipulihkan: ${count} peserta dipulihkan dari perangkat ini`);
        setRecall(new Set(local.recall ?? []));
        setRanking(local.ranking ?? {});
        dirtyRef.current = true; // akan di-autosave (menimpa remote yang lebih lama)
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundId, dance, judgeId]);

  // Bila suara terkunci untuk dansa ini datang belakangan (listener votes selesai
  // setelah mount), tampilkan isinya selama perangkat tidak sedang menyunting.
  const lockedVoteTs = votes.find((v) => v.dance === dance && v.locked)?.submittedAt?.seconds ?? 0;
  useEffect(() => {
    if (dirtyRef.current) return;
    const lockedVote = votes.find((v) => v.dance === dance && v.locked);
    if (!lockedVote) return;
    setRecall(new Set(lockedVote.recall ?? []));
    setRanking(lockedVote.ranking ?? {});
    setRestoredMsg(null); // data Supabase (terkirim) menang atas cadangan perangkat
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dance, lockedVoteTs]);

  // Adopsi remote HANYA bila tidak ada perubahan lokal yang belum tersimpan
  const remoteTs = remoteDraft?.updatedAt?.seconds ?? 0;
  useEffect(() => {
    if (dirtyRef.current) return;
    if (remoteTs && remoteTs !== appliedRemoteRef.current && remoteDraft) {
      appliedRemoteRef.current = remoteTs;
      setRecall(new Set(remoteDraft.recall ?? []));
      setRanking(remoteDraft.ranking ?? {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteTs]);

  // Autosave debounce 300ms + cadangan IndexedDB per ketukan
  const persist = useCallback(
    (next: DraftData, immediate = false) => {
      if (!roundId || !dance || !judgeId || !activeCategory) return;
      void backupDraft(eventId, roundId, judgeId, dance, next);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      const run = async () => {
        setSaveState("saving");
        try {
          await saveDraft(eventId, activeCategory.id, roundId, judgeId, dance, next);
          dirtyRef.current = false;
          setSaveState("idle");
        } catch {
          setSaveState("error");
        }
      };
      if (immediate) void run();
      else debounceRef.current = setTimeout(run, 300);
    },
    [eventId, roundId, dance, judgeId, activeCategory]
  );

  // Heartbeat 90 detik saat layar terlihat
  useEffect(() => {
    if (!eventId) return;
    const beat = () => {
      if (document.visibilityState === "visible") void heartbeat(eventId);
    };
    void beat();
    const t = setInterval(beat, 90_000);
    return () => clearInterval(t);
  }, [eventId]);

  const tapRecall = (bib: string) => {
    if (locked || needConfirm || takenOver || notMyCategory) return;
    const next = new Set(recall);
    if (next.has(bib)) next.delete(bib);
    else {
      if (quota > 0 && next.size >= quota) {
        toast("warn", `Batas pilihan = kuota (${quota}). Lepas salah satu dulu.`);
        return;
      }
      next.add(bib);
    }
    setRecall(next);
    dirtyRef.current = true;
    persist({ recall: [...next], ranking });
  };

  // ---- V3.3.1: BABAK FINAL = PEMILIHAN PERINGKAT LANGSUNG ----
  // Ketuk peserta -> lembar pilih peringkat dengan tombol 1..N (N = jumlah peserta
  // aktif). Peringkat yang sudah dipakai peserta lain dinonaktifkan (tampak milik
  // siapa), peringkat milik peserta ini disorot, bisa dihapus lewat tombol khusus.
  const [rankPickerBib, setRankPickerBib] = useState<string | null>(null);

  const tapRank = (bib: string) => {
    if (locked || needConfirm || takenOver || notMyCategory) return;
    setRankPickerBib(bib);
  };

  // V4.0.9 TAP-SWAP: peringkat milik peserta lain LANGSUNG DITUKAR tanpa perlu
  // hapus dulu (permintaan Pak Yudi 21/12). Logika di src/lib/rankSwap.ts (murni + unit test).
  const assignRank = (bib: string, r: number) => {
    if (locked || needConfirm || takenOver || notMyCategory) return;
    const owner = Object.entries(ranking).find(([b, rr]) => b !== bib && rr === r);
    const next = applyRankPick(ranking, bib, r);
    setRanking(next);
    dirtyRef.current = true;
    persist({ recall: [...recall], ranking: next });
    setRankPickerBib(null);
    flashSwap(bib, owner ? owner[0] : bib);
    if (owner) toast("success", `Peringkat ${r} DITUKAR: No. ${bib} ↔ No. ${owner[0]}`);
  };

  const removeRank = (bib: string) => {
    if (locked || needConfirm || takenOver || notMyCategory) return;
    const next = removeRankAt(ranking, bib);
    setRanking(next);
    dirtyRef.current = true;
    persist({ recall: [...recall], ranking: next });
    setRankPickerBib(null);
  };

  // V4.0.9 GESER: tekan-lama (~0,6 dtk) kartu peserta berperingkat lalu ketuk kartu
  // tujuan — posisi terisi = bertukar, posisi kosong = pindah. Logika sama dgn tap-swap.
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [flashBibs, setFlashBibs] = useState<string[]>([]);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashSwap = (a: string, b: string) => {
    setFlashBibs([a, b]);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashBibs([]), 800);
  };

  const startPress = (bib: string) => {
    if (!isFinal || locked || needConfirm || takenOver || notMyCategory || roundClosed) return;
    if (typeof ranking[bib] !== "number") return;
    pressTimer.current = setTimeout(() => {
      setDragFrom(bib);
      if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(60);
    }, 600);
  };
  const endPress = () => {
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; }
  };

  const handleCardTap = (bib: string) => {
    if (!isFinal) { tapRecall(bib); return; }
    if (dragFrom) {
      if (dragFrom === bib) { setDragFrom(null); return; }
      const next = dragRankTo(ranking, dragFrom, bib);
      if (next !== ranking) {
        setRanking(next);
        dirtyRef.current = true;
        persist({ recall: [...recall], ranking: next });
        flashSwap(dragFrom, bib);
        toast("success", `Peringkat ${ranking[dragFrom]} digeser ke No. ${bib}`);
      }
      setDragFrom(null);
      return;
    }
    tapRank(bib);
  };

  const clearDance = async () => {
    if (locked || needConfirm || takenOver || notMyCategory) return;
    const ok = await modal.confirm({ title: "Kosongkan pilihan dansa ini?", danger: true, confirmLabel: "Kosongkan" });
    if (!ok) return;
    setRecall(new Set());
    setRanking({});
    dirtyRef.current = true;
    persist({ recall: [], ranking: {} }, true);
    if (roundId && dance) void clearBackup(eventId, roundId, judgeId, dance);
  };

  const rankedCount = Object.keys(ranking).length;
  const canSubmit = isFinal ? sortedParts.length > 0 && rankedCount === sortedParts.length : true;

  const doSubmit = async () => {
    if (locked || needConfirm || takenOver || notMyCategory || !roundId || !dance || !activeCategory) return;
    if (!canSubmit) {
      toast("warn", isFinal ? `Nomori semua peserta dulu (${rankedCount}/${sortedParts.length})` : "");
      return;
    }
    const ok = await modal.confirm({
      title: "Kirim nilai?",
      message: "Nilai dikirim & TERKUNCI. Perubahan hanya bisa setelah operator membuka kunci.",
      confirmLabel: "Kirim",
    });
    if (!ok) return;
    try {
      const data: DraftData = { recall: [...recall], ranking };
      if (debounceRef.current) clearTimeout(debounceRef.current);
      dirtyRef.current = false;
      await saveDraft(eventId, activeCategory.id, roundId, judgeId, dance, data);
      await submitVote(eventId, activeCategory.id, roundId, judgeId, dance, data);
      toast("success", `Dansa ${dance} terkirim`);
      // Lanjut ke dansa berikutnya yang belum terkirim
      const nextUnsent = dances.find((d) => d !== dance && !votes.some((v) => v.dance === d && v.locked));
      if (nextUnsent) setDance(nextUnsent);
    } catch (e) {
      toast("error", `Gagal mengirim: ${friendlyError(e)}`);
      dirtyRef.current = true;
    }
  };

  const submittedCount = dances.filter((d) => votes.some((v) => v.dance === d && v.locked)).length;

  if (eventLoading) {
    return <div className="grid min-h-screen place-items-center text-slate-400">Memuat sesi lomba...</div>;
  }

  const roundClosed = !activeRound || activeRound.status !== "open";

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-slate-900 to-slate-800 text-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-xs font-bold text-slate-300">{event?.name ?? "Lomba"}</div>
            <div className="mt-0.5 text-xl leading-tight font-black text-white">{activeCategory?.name ?? "Kategori —"}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {activeRound ? (
                <span className="rounded-lg bg-emerald-500/25 px-2.5 py-1 text-sm font-black tracking-wide text-emerald-300">
                  RONDE {activeRound.index} · {activeRound.type.toUpperCase()}
                </span>
              ) : (
                <span className="rounded-lg bg-white/10 px-2.5 py-1 text-sm font-black text-slate-300">MENUNGGU RONDE…</span>
              )}
              <span className="text-xs font-bold text-slate-400">Juri: {judgeName}</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={toggleFs} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${fsActive ? "bg-emerald-600" : "bg-white/10"}`}>
              {fsActive ? "Keluar Layar Penuh" : "Layar Penuh"}
            </button>
            <button onClick={toggleWake} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${wakeActive ? "bg-emerald-600" : "bg-white/10"}`}>
              {wakeActive ? "Layar Aktif" : "Jaga Layar"}
            </button>
            <button onClick={() => void refreshAll()} className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-bold hover:bg-white/20">⟳ Muat Ulang</button>
            <button
              onClick={async () => {
                const ok = await modal.confirm({ title: "Keluar sesi juri?", confirmLabel: "Keluar" });
                if (!ok) return;
                await endSession(eventId);
                if (isClient) localStorage.removeItem("dej.juri.pointer");
                window.location.href = "/juri";
              }}
              className="rounded-lg border border-white/25 px-2.5 py-1.5 text-xs font-bold hover:bg-white/10"
            >
              Keluar
            </button>
          </div>
        </div>
        {/* Tab dansa */}
        {dances.length > 1 && (
          <div className="mx-auto flex max-w-3xl gap-1.5 overflow-x-auto px-3 pb-2">
            {dances.map((d) => {
              const submitted = votes.some((v) => v.dance === d && v.locked);
              return (
                <button
                  key={d}
                  onClick={() => setDance(d)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold transition ${
                    d === dance ? "bg-white text-brand-700 shadow" : submitted ? "bg-emerald-600/80 text-white" : "bg-white/10 text-slate-200"
                  }`}
                >
                  {d}
                  {submitted && <span>✓</span>}
                </button>
              );
            })}
            <span className="self-center px-2 text-[10px] font-bold text-slate-400">
              selesai {submittedCount}/{dances.length}
            </span>
          </div>
        )}
      </header>

      {/* Papan info besar: kategori + ronde + dance aktif */}
      <div className="mx-auto w-full max-w-3xl px-3 pt-3">
        <div className="rounded-2xl bg-slate-900 px-4 py-3 text-center text-white shadow">
          <div className="text-lg font-black leading-tight sm:text-xl">{activeCategory?.name ?? "Kategori —"}</div>
          <div className="mt-0.5 text-sm font-black text-emerald-300 sm:text-base">
            Ronde {activeRound ? `${activeRound.index} · ${activeRound.type}` : "menunggu…"}
            {dance ? ` · Dance ${dance}` : ""}
          </div>
        </div>
      </div>

      {/* Banner status */}
      <div className="mx-auto w-full max-w-3xl space-y-2 px-3 pt-3">
        {connError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
            <span>Koneksi data bermasalah: {friendlyError(connError)}</span>
            <button onClick={() => window.location.reload()} className="rounded-md bg-red-100 px-2 py-1 text-xs">Muat Ulang</button>
          </div>
        )}
        {takenOver && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
            Sesi diambil alih perangkat lain untuk nomor juri ini. Tablet ini tidak bisa menilai lagi — hubungi operator bila ini keliru.
          </div>
        )}
        {notMyCategory && !takenOver && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
            Kategori aktif ({activeCategory?.name}) bukan tugas Anda. Operator menetapkan kategori lain untuk juri ini — menunggu kategori tugas dibuka.
          </div>
        )}
        {needConfirm && !takenOver && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
            Menunggu konfirmasi operator. Pilihan dinonaktifkan sampai sesi dikonfirmasi.
          </div>
        )}
        {restoredMsg && (
          <div className="flex items-center justify-between rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-800">
            <span>{restoredMsg}</span>
            <button onClick={() => setRestoredMsg(null)} className="rounded-md bg-blue-100 px-2 py-1 text-xs">Tutup</button>
          </div>
        )}
        {!activeRound || roundClosed ? (
          <div className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-600">
            {activeRound
              ? event?.autoAdvance === true
                ? `Ronde ${activeRound.index} ${activeRound.type} selesai ditutup — OTOMATIS lanjut ke ronde berikutnya beberapa detik lagi (jangan keluar dari halaman ini).`
                : `Ronde ${activeRound.index} ${activeRound.type} sedang ${activeRound.status}. Menunggu operator membuka ronde berikutnya...`
              : "Menunggu operator menentukan ronde..."}
          </div>
        ) : locked ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
            Nilai dansa {dance} TERKIRIM & TERKUNCI. Hubungi operator untuk membuka kunci.
          </div>
        ) : null}
      </div>

      {/* Grid peserta */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-3 pb-40 pt-3">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {sortedParts.map((p) => {
            const picked = isFinal ? !!ranking[p.bib] : recall.has(p.bib);
            const flashing = flashBibs.includes(p.bib);
            const isDragSrc = dragFrom === p.bib;
            const isDragTarget = !!dragFrom && !isDragSrc;
            return (
              <button
                key={p.id}
                onClick={() => handleCardTap(p.bib)}
                onPointerDown={() => startPress(p.bib)}
                onPointerUp={endPress}
                onPointerLeave={endPress}
                onPointerCancel={endPress}
                onContextMenu={(e) => e.preventDefault()}
                disabled={locked || needConfirm || roundClosed || takenOver || notMyCategory}
                className={`flex min-h-[96px] select-none flex-col items-center justify-center rounded-2xl border-[2.5px] px-2 py-3 transition active:scale-95 disabled:opacity-50 ${
                  picked ? "border-emerald-500 bg-emerald-50 text-emerald-800 shadow-md" : "border-slate-300 bg-white text-slate-700"
                } ${flashing ? "ring-4 ring-emerald-400 animate-pulse" : ""} ${
                  isDragSrc ? "scale-105 border-amber-500 ring-4 ring-amber-400 bg-amber-50" : ""
                } ${isDragTarget && picked ? "border-amber-300 ring-2 ring-amber-200" : ""}`}
              >
                <span className="text-3xl font-extrabold tracking-tight">{p.bib}</span>
                {isFinal && ranking[p.bib] ? (
                  <span className="mt-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-extrabold text-white">Rank {ranking[p.bib]}</span>
                ) : showNames ? (
                  <span className="mt-1 max-w-full truncate text-xs font-semibold text-slate-500">{p.name}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {sortedParts.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Belum ada peserta aktif pada kategori ini.
          </div>
        )}
        {isFinal ? (
          <p className="mt-3 text-center text-xs text-slate-500">
            <b>Penilaian akhir pakai PERINGKAT</b> — ketuk peserta → pilih peringkat. Peringkat milik peserta lain <b>langsung DITUKAR</b> saat ditap (tanpa perlu hapus dulu). Bisa juga: <b>tekan-lama</b> kartu peserta berperingkat → ketuk kartu lain untuk menukar posisi. Setiap peserta wajib punya satu peringkat sebelum Kirim.
          </p>
        ) : (
          <p className="mt-3 text-center text-xs text-slate-500">
            Ketuk peserta untuk me-recall. Batas pilihan: <b>{quota}</b> peserta (kuota ronde).
          </p>
        )}
      </main>

      {/* V3.3.1: Lembar pemilih peringkat (babak Final) */}
      {(() => {
        const target = rankPickerBib ? sortedParts.find((p) => p.bib === rankPickerBib) : null;
        if (!target) return null;
        const mine = ranking[target.bib];
        const ranks = Array.from({ length: sortedParts.length }, (_, i) => i + 1);
        return (
          <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/60" onClick={() => setRankPickerBib(null)}>
            <div
              className="w-full max-w-3xl rounded-t-3xl border-t-4 border-brand-600 bg-white p-4 pb-8 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-lg font-extrabold text-slate-900">
                    Pilih Peringkat — No. <span className="text-brand-700">{target.bib}</span>
                  </div>
                  <div className="text-xs font-semibold text-slate-500">{target.name} · ketuk salah satu nomor peringkat</div>
                </div>
                <button onClick={() => setRankPickerBib(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-600">
                  Tutup
                </button>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {ranks.map((r) => {
                  const owner = Object.entries(ranking).find(([, rr]) => rr === r);
                  const isMine = mine === r;
                  const taken = !!owner && !isMine;
                  return (
                    <button
                      key={r}
                      onClick={() => assignRank(target.bib, r)}
                      className={`flex min-h-[72px] flex-col items-center justify-center rounded-2xl border-[2.5px] text-xl font-extrabold transition active:scale-95 ${
                        isMine
                          ? "border-emerald-500 bg-emerald-500 text-white shadow-md"
                          : taken
                            ? "border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100"
                            : "border-brand-300 bg-white text-brand-700 hover:bg-brand-50"
                      }`}
                    >
                      {r}
                      {isMine && <span className="text-[10px] font-bold uppercase">peringkat ini</span>}
                      {taken && <span className="text-[10px] font-bold leading-tight">dipakai no. {owner![0]}<br />tap = tukar</span>}
                    </button>
                  );
                })}
              </div>
              {typeof mine === "number" && (
                <button
                  onClick={() => removeRank(target.bib)}
                  className="mt-3 w-full rounded-xl border border-amber-300 bg-amber-50 py-3 text-sm font-extrabold text-amber-800"
                >
                  Hapus Peringkat {mine} dari No. {target.bib}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Dock bawah */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-3 py-3">
          <div className="text-sm font-extrabold text-slate-700">
            {isFinal ? `${rankedCount}/${sortedParts.length} dinomori` : `${recall.size}/${quota || "?"} dipilih`}
          </div>
          <div className={`text-xs font-bold ${saveState === "error" ? "text-red-600" : saveState === "saving" ? "text-blue-600" : "text-emerald-600"}`}>
            {saveState === "error" ? "Gagal menyimpan - dicoba ulang otomatis" : saveState === "saving" ? "Menyimpan..." : "Tersimpan"}
          </div>
          <div className="flex gap-2">
            <button onClick={clearDance} disabled={locked || needConfirm || roundClosed || takenOver || notMyCategory} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold text-slate-700 disabled:opacity-40">
              Kosongkan
            </button>
            <button
              onClick={doSubmit}
              disabled={locked || needConfirm || roundClosed || takenOver || notMyCategory || !canSubmit}
              className="rounded-xl bg-brand-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg hover:bg-brand-700 disabled:opacity-40"
            >
              {locked ? "Terkirim ✓" : "Kirim"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
