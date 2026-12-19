"use client";

/**
 * V3.3 — MESIN OTOMATISASI RONDE.
 * Berjalan di perangkat operator selama halaman ini terbuka (paket Spark tidak punya
 * Cloud Functions). Reaktif terhadap onSnapshot: begitu kondisi terpenuhi, pipeline
 * berjalan sendiri tanpa klik:
 *
 * LANJUTKAN OTOMATIS (event.autoAdvance):
 *   semua juri aktif selesai mengirim semua dansa pada ronde AKTIF (open)
 *   -> tutup ronde -> (gugur otomatis bila aktif, kalau tidak: semua peserta aktif lanjut)
 *   -> buat ronde berikutnya -> GO-LIVE 1 klik: tablet juri otomatis pindah ronde.
 *
 * GUGUR OTOMATIS (event.autoEliminate):
 *   ronde CLOSED + semua suara lengkap -> eliminasi dieksekusi otomatis:
 *   peserta di bawah kuota (termasuk tanda 0 / tanpa nilai) langsung ditandai GUGUR.
 *
 * Pengaman: kunci single-flight (anti dobel eksekusi), penanda gagal per ronde
 * (anti loop ulang saat syarat gagal), validasi diulang DI DALAM transaksi Firestore.
 */
import { useEffect, useRef } from "react";
import { useEventData } from "@/lib/eventContext";
import { evaluateAutomation, judgesForCategory } from "@/lib/automation";
import { advanceAllParticipants, openRoundLive, performElimination, setRoundStatus } from "@/lib/operatorActions";
import { nextRoundType } from "@/lib/scoring";
import { useToast } from "@/components/Toast";

export default function AutomationRunner({ actor }: { actor: string }) {
  const { eventId, event, activeCategory, activeRound, judges, votes, participants } = useEventData();
  const toast = useToast();
  const running = useRef(false);
  const failed = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (running.current) return;
    if (!event || !activeCategory || !activeRound) return;
    const autoEliminate = event.autoEliminate === true;
    const autoAdvance = event.autoAdvance === true;
    if (!autoEliminate && !autoAdvance) return;

    const status = activeRound.status;
    // Pemicu lanjut otomatis: ronde aktif masih open (ditutup otomatis oleh mesin).
    const closeTrigger = autoAdvance && status === "open";
    // Pemicu gugur otomatis: ronde sudah ditutup (manual ATAU otomatis) & belum diproses.
    const elimTrigger = autoEliminate && status === "closed";
    if (!closeTrigger && !elimTrigger) return;

    const catId = activeCategory.id;
    const dances = activeCategory.dances;
    const activeCount = participants.filter((p) => p.status === "active").length;
    const state = evaluateAutomation({
      dances,
      judges: judges.map((j) => ({ id: j.id, name: j.name, active: j.active, allowedCategories: j.allowedCategories })),
      votes: votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance })),
      categoryId: catId,
      activeParticipants: activeCount,
    });
    // Masih menunggu suara juri / tidak ada juri-peserta-dansa -> diam dulu.
    if (!state.complete) return;

    const key = `${activeRound.id}:${closeTrigger ? "close" : "elim"}`;
    if (failed.current.has(key)) return;

    const roundLabel = `Ronde ${activeRound.index} (${activeRound.type})`;
    const roundId = activeRound.id;
    const roundIndex = activeRound.index;
    const roundType = activeRound.type;
    const payload = {
      dances,
      judges: judgesForCategory(
        judges.map((j) => ({ id: j.id, name: j.name, active: j.active, allowedCategories: j.allowedCategories })),
        catId
      ),
      participants: participants.map((p) => ({ bib: p.bib, name: p.name, status: p.status })),
      votes: votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance, recall: v.recall, ranking: v.ranking })),
      round: { id: roundId, type: roundType, status: status, quota: activeRound.quota, index: roundIndex },
    };
    const wasOpen = closeTrigger && status === "open";
    const goToNext = autoAdvance;

    running.current = true;
    (async () => {
      try {
        // 1. Lanjutkan otomatis: tutup ronde yang masih terbuka
        if (wasOpen) {
          await setRoundStatus(actor, eventId, catId, roundId, "closed", roundLabel);
        }
        // 2. Olah ronde: eliminasi otomatis (bila aktif) atau lanjutkan semua peserta aktif
        let nextRoundId: string | null = null;
        if (autoEliminate) {
          const res = await performElimination(actor, eventId, catId, payload, event.autoTieResolution ?? "all");
          nextRoundId = res.nextRoundId;
          toast("success", `Gugur otomatis ${roundLabel}: ${res.advanced.length} lolos, ${res.eliminated.length} gugur`);
        } else {
          const res = await advanceAllParticipants(actor, eventId, catId, payload);
          nextRoundId = res.nextRoundId;
          toast("success", `Lanjutkan otomatis ${roundLabel}: ${res.advanced.length} peserta lanjut tanpa eliminasi`);
        }
        // 3. GO-LIVE ronde berikutnya — semua tablet juri otomatis pindah tanpa refresh
        if (goToNext && nextRoundId) {
          const nextType = nextRoundType(roundType);
          await openRoundLive(actor, eventId, catId, nextRoundId, `${roundIndex + 1} ${nextType ?? ""}`);
          toast("success", `Ronde ${roundIndex + 1} (${nextType ?? ""}) GO-LIVE otomatis — semua tablet juri langsung pindah`);
        }
      } catch (e) {
        failed.current.add(key);
        toast("error", `Otomatisasi terhenti pada ${roundLabel}: ${(e as Error).message}`);
      } finally {
        running.current = false;
      }
    })();
  }, [event, activeCategory, activeRound, judges, votes, participants, eventId, actor, toast]);

  return null;
}
