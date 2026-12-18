import { describe, expect, it } from "vitest";
import { evaluateElimination } from "@/lib/elimination";
import type { ElimVote } from "@/lib/elimination";

const judges = [
  { id: "J1", name: "Juri 1", active: true },
  { id: "J2", name: "Juri 2", active: true },
  { id: "J3", name: "Juri 3", active: true },
];
const participants = ["101", "102", "103", "104", "105", "106"].map((b) => ({
  bib: b,
  name: `Peserta ${b}`,
  status: "active" as const,
}));

const closedRecallRound = { id: "R1", type: "Penyisihan" as const, status: "closed" as const, quota: 3 };

/** Tanda: 101=5, 102=4, 103=4, 104=3, 105=2, 106=0 -> kuota 3 tanpa seri. */
function recallVotesNoTie(): ElimVote[] {
  return [
    { judgeId: "J1", dance: "C", recall: ["101", "102", "103"], locked: true },
    { judgeId: "J1", dance: "R", recall: ["101", "102", "104"], locked: true },
    { judgeId: "J2", dance: "C", recall: ["101", "102", "104"], locked: true },
    { judgeId: "J2", dance: "R", recall: ["101", "103", "104"], locked: true },
    { judgeId: "J3", dance: "C", recall: ["101", "103", "105"], locked: true },
    { judgeId: "J3", dance: "R", recall: ["102", "103", "105"], locked: true },
  ];
}

/** Tanda: 101=5, lalu 102/103/104 seri di 4 -> kuota 3 hanya menyisakan 2 slot. */
function recallVotesTie(): ElimVote[] {
  return [
    { judgeId: "J1", dance: "C", recall: ["101", "102", "103"], locked: true },
    { judgeId: "J1", dance: "R", recall: ["101", "102", "104"], locked: true },
    { judgeId: "J2", dance: "C", recall: ["101", "102", "104"], locked: true },
    { judgeId: "J2", dance: "R", recall: ["101", "103", "104"], locked: true },
    { judgeId: "J3", dance: "C", recall: ["101", "103", "105"], locked: true },
    { judgeId: "J3", dance: "R", recall: ["102", "103", "104"], locked: true },
  ];
}

describe("gerbang eliminasi", () => {
  it("menolak saat ronde belum ditutup, suara kosong, dan juri belum kirim", () => {
    const res = evaluateElimination({
      round: { ...closedRecallRound, status: "open" },
      dances: ["C", "R"],
      judges,
      participants,
      votes: [],
    });
    const byId = Object.fromEntries(res.checks.map((c) => [c.id, c.ok]));
    expect(byId.closed).toBe(false);
    expect(byId.submitted).toBe(false);
    expect(byId.votes).toBe(false);
    expect(res.canProceed).toBe(false);
  });

  it("lolos semua syarat pada ronde recall lengkap tanpa seri", () => {
    const res = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants,
      votes: recallVotesNoTie(),
    });
    expect(res.checks.every((c) => c.ok)).toBe(true);
    expect(res.canProceed).toBe(true);
    expect(res.advancingPreview).toEqual(["101", "102", "103"]);
    expect(res.eliminatingPreview).toEqual(["104", "105", "106"]);
  });

  it("menolak saat ada seri di garis kuota yang belum diputuskan, lolos setelah resolusi", () => {
    // 102, 103, 104 seri di tanda 4 - hanya 2 slot tersisa
    const res = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants,
      votes: recallVotesTie(),
    });
    expect(res.tieBibs).toEqual(["102", "103", "104"]);
    expect(res.canProceed).toBe(false);

    const resAll = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants,
      votes: recallVotesTie(),
      resolution: "all",
    });
    expect(resAll.canProceed).toBe(true);
    expect(resAll.advancingPreview).toEqual(["101", "102", "103", "104"]); // loloskan semua yang seri

    const resElim = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants,
      votes: recallVotesTie(),
      resolution: "eliminate",
    });
    expect(resElim.advancingPreview).toEqual(["101"]);
    expect(resElim.eliminatingPreview).toEqual(["102", "103", "104", "105", "106"]);
  });

  it("menolak saat juri aktif belum mengirim salah satu dansa", () => {
    const votes = recallVotesNoTie().filter((v) => !(v.judgeId === "J3" && v.dance === "R"));
    const res = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants,
      votes,
    });
    expect(res.checks.find((c) => c.id === "submitted")?.ok).toBe(false);
    expect(res.missing).toEqual([{ judgeId: "J3", dance: "R" }]);
    expect(res.canProceed).toBe(false);
  });

  it("final multi-dansa: peserta yang belum dinomori menolak eliminasi", () => {
    const finalRound = { id: "R4", type: "Final" as const, status: "closed" as const, quota: 6 };
    const completeRanking = (suffix = ""): Record<string, number> => {
      const r: Record<string, number> = {};
      ["101", "102", "103"].forEach((b, i) => (r[b] = i + 1));
      void suffix;
      return r;
    };
    const votes: ElimVote[] = [];
    for (const j of judges) {
      for (const d of ["C", "R"]) {
        votes.push({ judgeId: j.id, dance: d, ranking: completeRanking(), locked: true });
      }
    }
    const resOk = evaluateElimination({ round: finalRound, dances: ["C", "R"], judges, participants: participants.slice(0, 3), votes });
    expect(resOk.isFinal).toBe(true);
    expect(resOk.checks.every((c) => c.ok)).toBe(true);
    expect(resOk.canProceed).toBe(true);

    // Hapus satu ranking (bib 103 pada satu sel) -> tidak lengkap
    const broken: ElimVote[] = votes.map((v) =>
      v.judgeId === "J2" && v.dance === "R" ? { ...v, ranking: { "101": 1, "102": 2 } } : v
    );
    const resBad = evaluateElimination({ round: finalRound, dances: ["C", "R"], judges, participants: participants.slice(0, 3), votes: broken });
    expect(resBad.checks.find((c) => c.id === "complete")?.ok).toBe(false);
    expect(resBad.incompleteBibs).toContain("103");
    expect(resBad.canProceed).toBe(false);
  });

  it("peserta yang sudah gugur tidak ikut dihitung", () => {
    const parts = participants.map((p) => (p.bib === "106" ? { ...p, status: "eliminated" as const } : p));
    const res = evaluateElimination({
      round: closedRecallRound,
      dances: ["C", "R"],
      judges,
      participants: parts,
      votes: recallVotesNoTie(),
    });
    expect(res.eliminatingPreview).not.toContain("106");
    expect(res.rows.find((r) => r.bib === "106")).toBeUndefined();
  });
});
