/**
 * Gerbang eliminasi (murni, tanpa dependensi Firebase).
 * Dipakai dua kali: (1) preview checklist di UI, (2) validasi ulang DI DALAM
 * transaksi Firestore sebelum menulis. Semua syarat wajib hijau sebelum eksekusi.
 */
import type { RoundStatus, RoundType } from "./types";
import { computeRecallResults, decideRecall } from "./scoring";

export interface ElimJudge {
  id: string;
  name: string;
  active: boolean;
}

export interface ElimParticipant {
  bib: string;
  name: string;
  status: "active" | "eliminated";
}

export interface ElimVote {
  judgeId: string;
  dance: string;
  recall?: string[];
  ranking?: Record<string, number>;
  locked?: boolean;
}

export interface EvalCheck {
  id: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export type TieResolution = "auto" | "all" | "eliminate" | "manual";

export interface EvalResult {
  checks: EvalCheck[];
  canProceed: boolean;
  isFinal: boolean;
  /** Hasil recall terurut (ronde recall). */
  rows: { bib: string; marks: number }[];
  cutoff: number | null;
  above: string[];
  tieBibs: string[];
  /** Peserta tanpa nilai lengkap (final). */
  incompleteBibs: string[];
  /** Sel nilai yang belum dikirim (juri x dansa). */
  missing: { judgeId: string; dance: string }[];
  /** Preview lolos/gugur - null bila masih butuh keputusan seri. */
  advancingPreview: string[] | null;
  eliminatingPreview: string[] | null;
}

export function evaluateElimination(input: {
  round: { id: string; type: RoundType; status: RoundStatus; quota: number };
  dances: string[];
  judges: ElimJudge[];
  participants: ElimParticipant[];
  votes: ElimVote[];
  resolution?: TieResolution;
  manualAdvancing?: string[];
}): EvalResult {
  const { round, dances, judges, participants, votes, resolution, manualAdvancing } = input;
  const activeJudges = judges.filter((j) => j.active);
  const activeBibs = participants.filter((p) => p.status === "active").map((p) => p.bib);
  const isFinal = round.type === "Final";

  // 1. Ronde harus sudah ditutup
  const checkClosed: EvalCheck = {
    id: "closed",
    label: "Ronde sudah ditutup",
    ok: round.status === "closed",
    detail: `Status ronde: ${round.status}`,
  };

  // 2. Semua juri aktif sudah mengirim untuk semua dansa
  const missing: { judgeId: string; dance: string }[] = [];
  for (const j of activeJudges) {
    for (const d of dances) {
      const found = votes.some((v) => v.judgeId === j.id && v.dance === d);
      if (!found) missing.push({ judgeId: j.id, dance: d });
    }
  }
  const checkSubmitted: EvalCheck = {
    id: "submitted",
    label: "Semua juri aktif sudah mengirim nilai",
    ok: missing.length === 0,
    detail: missing.length === 0
      ? `${activeJudges.length} juri aktif x ${dances.length} dansa lengkap`
      : `Belum kirim: ${missing.map((m) => `${m.judgeId}/${m.dance}`).join(", ")}`,
  };

  // 3. Ada suara masuk
  const checkVotes: EvalCheck = {
    id: "votes",
    label: "Ada suara yang masuk",
    ok: votes.length > 0,
    detail: `${votes.length} kiriman juri`,
  };

  // 4. Semua peserta mendapat nilai lengkap
  const incompleteBibs: string[] = [];
  if (isFinal) {
    for (const b of activeBibs) {
      const complete = activeJudges.every((j) =>
        dances.every((d) => {
          const v = votes.find((x) => x.judgeId === j.id && x.dance === d);
          return !!v && typeof v.ranking?.[b] === "number";
        })
      );
      if (!complete) incompleteBibs.push(b);
    }
  }
  const checkComplete: EvalCheck = {
    id: "complete",
    label: isFinal ? "Semua peserta dinilai lengkap oleh semua juri" : "Semua peserta punya lembar nilai",
    ok: incompleteBibs.length === 0 && checkSubmitted.ok,
    detail: incompleteBibs.length > 0 ? `Belum lengkap: ${incompleteBibs.join(", ")}` : undefined,
  };

  // 5. Seri di garis kuota sudah diputuskan
  let above: string[] = [];
  let tieBibs: string[] = [];
  let cutoff: number | null = null;
  let rows: { bib: string; marks: number }[] = [];
  let advancing: string[] | null = null;
  if (!isFinal && votes.length > 0 && activeBibs.length > 0) {
    const cells = votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance, recall: v.recall ?? [] }));
    rows = computeRecallResults(cells, activeBibs);
    const dec = decideRecall(rows, round.quota);
    above = dec.above;
    tieBibs = dec.tieBibs;
    cutoff = dec.cutoff;
    advancing = dec.advancing;
  }

  let resolved = tieBibs.length === 0;
  let eliminating: string[] | null =
    tieBibs.length === 0 && advancing !== null ? activeBibs.filter((b) => !advancing!.includes(b)) : null;
  if (tieBibs.length > 0 && resolution === "auto") {
    // DEFAULT: kuota TEPAT — yang seri di garis batas dipecah otomatis
    // (marks sama -> no. dada terkecil yang lolos). Tidak pernah melebihi kuota.
    const need = Math.max(0, round.quota - above.length);
    const picked = [...tieBibs]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .slice(0, need);
    advancing = [...above, ...picked];
    eliminating = activeBibs.filter((b) => !advancing!.includes(b));
    resolved = true;
  } else if (tieBibs.length > 0 && resolution === "all") {
    advancing = [...above, ...tieBibs];
    eliminating = activeBibs.filter((b) => !advancing!.includes(b));
    resolved = true;
  } else if (tieBibs.length > 0 && resolution === "eliminate") {
    advancing = [...above];
    eliminating = activeBibs.filter((b) => !advancing!.includes(b));
    resolved = true;
  } else if (tieBibs.length > 0 && resolution === "manual" && manualAdvancing) {
    advancing = [...manualAdvancing];
    eliminating = activeBibs.filter((b) => !advancing!.includes(b));
    resolved = advancing.length > 0;
  }

  const checkTie: EvalCheck = {
    id: "tie",
    label: "Seri di garis kuota sudah diputuskan",
    ok: resolved,
    detail: tieBibs.length === 0
      ? "Tidak ada seri di garis batas"
      : `Seri (tanda ${cutoff ?? 0}): ${tieBibs.join(", ")}`,
  };

  const checks = [checkClosed, checkSubmitted, checkVotes, checkComplete, checkTie];
  const canProceed = checks.every((c) => c.ok) && (isFinal ? true : advancing !== null);

  return {
    checks,
    canProceed,
    isFinal,
    rows,
    cutoff,
    above,
    tieBibs,
    incompleteBibs,
    missing,
    advancingPreview: advancing,
    eliminatingPreview: eliminating,
  };
}
