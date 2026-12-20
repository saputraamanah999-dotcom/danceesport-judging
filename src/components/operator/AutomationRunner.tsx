"use client";

/**
 * V3.3.1 — MESIN OTOMATISASI RONDE.
 * Berjalan di perangkat operator selama halaman ini terbuka (paket Spark tidak punya
 * Cloud Functions). Reaktif terhadap onSnapshot: begitu kondisi terpenuhi, mesin
 * menampilkan HITUNG MUNDUR 5 DETIK (jeda aman agar tulisan juri terakhir benar-benar
 * masuk & operator bisa membatalkan), lalu pipeline berjalan sendiri tanpa klik:
 *
 * LANJUTKAN OTOMATIS (event.autoAdvance):
 *   semua juri aktif selesai mengirim semua dansa pada ronde AKTIF (open)
 *   -> tutup ronde -> (gugur otomatis bila aktif, kalau tidak: semua peserta aktif lanjut)
 *   -> buat ronde berikutnya -> GO-LIVE 1 klik: tablet juri otomatis pindah.
 *
 * GUGUR OTOMATIS (event.autoEliminate):
 *   ronde CLOSED + semua suara lengkap -> eliminasi dieksekusi otomatis:
 *   peserta di bawah kuota (termasuk tanda 0 / tanpa nilai) langsung ditandai GUGUR.
 *
 * Pengaman: kunci single-flight (anti dobel eksekusi), penanda gagal per ronde yang
 * KEDALUWARSA 60 detik (anti loop ulang + tetap mencoba lagi sendiri), tombol batalkan,
 * validasi diulang DI DALAM RPC Postgres (atomik), dan pesan error yang jelas.
 */
import { useEffect, useRef, useState } from "react";
import { useEventData } from "@/lib/eventContext";
import { evaluateAutomation, judgesForCategory } from "@/lib/automation";
import { advanceAllParticipants, openRoundLive, performElimination, setRoundStatus, type EliminationContextData } from "@/lib/operatorActions";
import { nextRoundType } from "@/lib/scoring";
import { friendlyError } from "@/lib/errors";
import { useToast } from "@/components/Toast";

const COUNTDOWN_SECONDS = 5;
const FAIL_RETRY_MS = 60_000;

interface StagedRun {
  key: string;
  label: string;
  wasOpen: boolean;
  goToNext: boolean;
  useEliminate: boolean;
  payload: EliminationContextData;
}

export default function AutomationRunner({ actor }: { actor: string }) {
  const { eventId, event, activeCategory, activeRound, judges, votes, participants, refreshAll } = useEventData();
  const toast = useToast();
  const running = useRef(false);
  const failed = useRef<Record<string, number>>({});
  const stagedRef = useRef<StagedRun | null>(null);
  const [pending, setPending] = useState<{ key: string; secondsLeft: number; label: string } | null>(null);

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
    // Masih menunggu suara juri / tidak ada juri-peserta-dansa -> diam (dan batal stage lama).
    if (!state.complete) {
      if (stagedRef.current) {
        stagedRef.current = null;
        setPending(null);
      }
      return;
    }

    const key = `${activeRound.id}:${closeTrigger ? "close" : "elim"}`;
    const failedAt = failed.current[key];
    if (failedAt && Date.now() - failedAt < FAIL_RETRY_MS) return;

    const roundLabel = `Ronde ${activeRound.index} (${activeRound.type})`;
    const payload: EliminationContextData = {
      dances,
      judges: judgesForCategory(
        judges.map((j) => ({ id: j.id, name: j.name, active: j.active, allowedCategories: j.allowedCategories })),
        catId
      ),
      participants: participants.map((p) => ({ bib: p.bib, name: p.name, status: p.status })),
      votes: votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance, recall: v.recall, ranking: v.ranking })),
      round: { id: activeRound.id, type: activeRound.type, status, quota: activeRound.quota, index: activeRound.index },
    };
    const staged: StagedRun = {
      key,
      label: `${roundLabel} — ${closeTrigger ? "ditutup & dilanjutkan" : "diproses (eliminasi)"}`,
      wasOpen: closeTrigger && status === "open",
      goToNext: autoAdvance,
      useEliminate: autoEliminate,
      payload,
    };
    // Hitung mundur hanya dimulai bila stage berubah (bukan setiap snapshot).
    if (stagedRef.current?.key !== key) {
      stagedRef.current = staged;
      setPending({ key, secondsLeft: COUNTDOWN_SECONDS, label: staged.label });
    } else {
      stagedRef.current = staged; // segarkan payload, biarkan hitung mundur berjalan
    }
  }, [event, activeCategory, activeRound, judges, votes, participants, eventId]);

  // Tick hitung mundur 1 detik per langkah.
  useEffect(() => {
    if (!pending || pending.secondsLeft <= 0) return;
    const t = setTimeout(() => {
      setPending((p) => (p ? { ...p, secondsLeft: p.secondsLeft - 1 } : p));
    }, 1000);
    return () => clearTimeout(t);
  }, [pending]);

  // Eksekusi pipeline saat hitung mundur mencapai nol.
  useEffect(() => {
    if (!pending || pending.secondsLeft > 0 || running.current) return;
    const staged = stagedRef.current;
    if (!staged || staged.key !== pending.key) {
      setPending(null);
      return;
    }
    running.current = true;
    (async () => {
      try {
        // 1. Lanjutkan otomatis: tutup ronde yang masih terbuka
        if (staged.wasOpen) {
          await setRoundStatus(actor, eventId, activeCategory!.id, staged.payload.round.id, "closed", staged.label);
        }
        // 2. Olah ronde: eliminasi otomatis (bila aktif) atau lanjutkan semua peserta aktif
        let nextRoundId: string | null = null;
        if (staged.useEliminate) {
          const res = await performElimination(actor, eventId, activeCategory!.id, staged.payload, event?.autoTieResolution ?? "all");
          nextRoundId = res.nextRoundId;
          toast("success", `Gugur otomatis: ${res.advanced.length} lolos, ${res.eliminated.length} gugur`);
          void refreshAll();
        } else {
          const res = await advanceAllParticipants(actor, eventId, activeCategory!.id, staged.payload);
          nextRoundId = res.nextRoundId;
          toast("success", `Lanjutkan otomatis: ${res.advanced.length} peserta lanjut tanpa eliminasi`);
          void refreshAll();
        }
        // 3. GO-LIVE ronde berikutnya — semua tablet juri otomatis pindah tanpa refresh
        if (staged.goToNext && nextRoundId) {
          const nextType = nextRoundType(staged.payload.round.type);
          await openRoundLive(actor, eventId, activeCategory!.id, nextRoundId, `${staged.payload.round.index + 1} ${nextType ?? ""}`);
          toast("success", `Ronde berikutnya (${nextType ?? ""}) GO-LIVE otomatis — semua tablet juri langsung pindah`);
        }
      } catch (e) {
        failed.current[staged.key] = Date.now();
        toast("error", `Otomatisasi terhenti pada ${staged.label}: ${friendlyError(e)}`);
      } finally {
        stagedRef.current = null;
        setPending(null);
        running.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  const cancel = () => {
    const staged = stagedRef.current;
    stagedRef.current = null;
    setPending(null);
    if (staged) {
      failed.current[staged.key] = Date.now();
      toast("warn", "Otomatisasi dibatalkan operator — dicoba lagi otomatis dalam 60 detik bila syarat masih terpenuhi");
    }
  };

  return (
    <>
      {pending && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-2xl border border-brand-300 bg-white px-4 py-3 shadow-2xl">
          <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-brand-600 text-lg font-black text-white tabular-nums">
            {pending.secondsLeft}
          </span>
          <div className="max-w-[240px]">
            <div className="text-xs font-extrabold text-slate-900">⚙️ Otomatisasi dalam {pending.secondsLeft} detik</div>
            <div className="text-[11px] font-semibold text-slate-500">{pending.label}</div>
          </div>
          <button onClick={cancel} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
            Batalkan
          </button>
        </div>
      )}
    </>
  );
}
