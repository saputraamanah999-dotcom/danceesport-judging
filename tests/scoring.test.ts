import { describe, expect, it } from "vitest";
import {
  computeRecallResults,
  decideRecall,
  computeRule10,
  computeRule11,
  suggestQuota,
  nextRoundType,
  pointsForPlace,
  DEFAULT_POINTS_TABLE,
  type VoteCell,
} from "@/lib/scoring";

// ---------------------------------------------------------------------------
// RECALL
// ---------------------------------------------------------------------------

describe("recall", () => {
  it("menjumlahkan tanda recall lintas juri", () => {
    const cells: VoteCell[] = [
      { judgeId: "J1", dance: "C", recall: ["101", "102", "103"] },
      { judgeId: "J2", dance: "C", recall: ["101", "102", "104"] },
      { judgeId: "J3", dance: "C", recall: ["101", "103", "104"] },
      { judgeId: "J4", dance: "C", recall: ["102", "103", "105"] },
    ];
    const rows = computeRecallResults(cells, ["101", "102", "103", "104", "105", "106"]);
    expect(rows).toEqual([
      { bib: "101", marks: 3 },
      { bib: "102", marks: 3 },
      { bib: "103", marks: 3 },
      { bib: "104", marks: 2 },
      { bib: "105", marks: 1 },
      { bib: "106", marks: 0 },
    ]);
  });

  it("kuota terisi tanpa seri -> semua lolos ditentukan otomatis", () => {
    const rows = [
      { bib: "101", marks: 3 },
      { bib: "102", marks: 3 },
      { bib: "103", marks: 3 },
      { bib: "104", marks: 2 },
      { bib: "105", marks: 1 },
      { bib: "106", marks: 0 },
    ];
    const dec = decideRecall(rows, 3);
    expect(dec.tieBibs).toEqual([]);
    expect(dec.advancing).toEqual(["101", "102", "103"]);
    expect(dec.cutoff).toBe(3);
  });

  it("seri di garis kuota -> butuh keputusan operator", () => {
    const rows = [
      { bib: "101", marks: 3 },
      { bib: "102", marks: 3 },
      { bib: "103", marks: 3 },
      { bib: "104", marks: 2 },
    ];
    const dec = decideRecall(rows, 2);
    expect(dec.advancing).toBeNull();
    expect(dec.tieBibs).toEqual(["101", "102", "103"]);
    expect(dec.above).toEqual([]);
  });

  it("multi-dansa: tanda dijumlahkan lintas dansa", () => {
    const cells: VoteCell[] = [
      { judgeId: "J1", dance: "C", recall: ["101", "102"] },
      { judgeId: "J1", dance: "R", recall: ["101", "103"] },
      { judgeId: "J2", dance: "C", recall: ["101", "102"] },
      { judgeId: "J2", dance: "R", recall: ["102", "103"] },
    ];
    const rows = computeRecallResults(cells, ["101", "102", "103"]);
    expect(rows.find((r) => r.bib === "101")?.marks).toBe(3);
    expect(rows.find((r) => r.bib === "102")?.marks).toBe(3);
    expect(rows.find((r) => r.bib === "103")?.marks).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// FINAL - RULE 10 (satu dansa)
// ---------------------------------------------------------------------------

describe("Rule 10 (final satu dansa)", () => {
  it("urutan klasik dengan mayoritas", () => {
    const ranksByBib: Record<string, number[]> = {
      "11": [1, 1, 2, 2, 1],
      "12": [2, 3, 1, 1, 2],
      "13": [3, 2, 3, 3, 3],
      "14": [4, 4, 4, 4, 4],
      "15": [5, 5, 6, 5, 6],
      "16": [6, 6, 5, 6, 5],
    };
    const res = computeRule10(ranksByBib, 5);
    expect(res.map((r) => r.bibs[0])).toEqual(["11", "12", "13", "14", "15", "16"]);
    expect(res.every((r) => !r.tied)).toBe(true);
  });

  it("tanpa mayoritas tempat 1 -> kaskade ke tempat 2 (Rule 10 resmi)", () => {
    const ranksByBib: Record<string, number[]> = {
      A: [1, 1, 2, 3, 3],
      B: [2, 2, 1, 2, 2],
    };
    const res = computeRule10(ranksByBib, 5);
    expect(res).toEqual([
      { place: 1, bibs: ["B"], tied: false },
      { place: 2, bibs: ["A"], tied: false },
    ]);
  });

  it("mayoritas identik di semua tingkat -> dead heat (seri)", () => {
    const ranksByBib: Record<string, number[]> = {
      A: [1, 1, 2, 2, 3],
      B: [2, 2, 1, 1, 3],
      C: [3, 3, 3, 3, 3],
    };
    const res = computeRule10(ranksByBib, 5);
    expect(res[0]).toEqual({ place: 1, bibs: ["A", "B"], tied: true });
    expect(res[1]).toEqual({ place: 3, bibs: ["C"], tied: false });
  });
});

// ---------------------------------------------------------------------------
// FINAL - RULE 11 (multi-dansa)
// ---------------------------------------------------------------------------

describe("Rule 11 (final multi-dansa)", () => {
  it("total tempat terkecil menang tanpa seri", () => {
    const cells: VoteCell[] = [
      { judgeId: "J1", dance: "C", ranking: { A: 1, B: 2, C: 3 } },
      { judgeId: "J2", dance: "C", ranking: { A: 1, B: 2, C: 3 } },
      { judgeId: "J3", dance: "C", ranking: { A: 1, B: 2, C: 3 } },
      { judgeId: "J1", dance: "R", ranking: { A: 1, B: 2, C: 3 } },
      { judgeId: "J2", dance: "R", ranking: { A: 1, B: 2, C: 3 } },
      { judgeId: "J3", dance: "R", ranking: { A: 2, B: 1, C: 3 } },
    ];
    const res = computeRule11(cells, ["A", "B", "C"]);
    expect(res.map((r) => r.bibs[0])).toEqual(["A", "B", "C"]);
  });

  it("total seri -> diputuskan mayoritas tempat agregat (5 first-place vs 3)", () => {
    // 3 dansa x 3 juri = 9 sel; half = 4.5
    const cells: VoteCell[] = [
      { judgeId: "J1", dance: "C", ranking: { A: 1, B: 2 } },
      { judgeId: "J2", dance: "C", ranking: { A: 1, B: 2 } },
      { judgeId: "J3", dance: "C", ranking: { A: 1, B: 2 } },
      { judgeId: "J1", dance: "R", ranking: { A: 1, B: 2 } },
      { judgeId: "J2", dance: "R", ranking: { A: 1, B: 2 } },
      { judgeId: "J3", dance: "R", ranking: { A: 2, B: 2 } },
      { judgeId: "J1", dance: "S", ranking: { A: 3, B: 1 } },
      { judgeId: "J2", dance: "S", ranking: { A: 3, B: 1 } },
      { judgeId: "J3", dance: "S", ranking: { A: 2, B: 1 } },
    ];
    // total A = 1+1+1+1+1+2+3+3+2 = 15 ; total B = 2*6+1*3 = 15
    const res = computeRule11(cells, ["A", "B"]);
    expect(res[0]).toEqual({ place: 1, bibs: ["A"], tied: false });
    expect(res[1]).toEqual({ place: 2, bibs: ["B"], tied: false });
  });

  it("mayoritas agregat sama di semua tingkat -> seri dipertahankan", () => {
    const cells: VoteCell[] = [
      { judgeId: "J1", dance: "C", ranking: { A: 1, B: 2 } },
      { judgeId: "J2", dance: "C", ranking: { A: 2, B: 1 } },
      { judgeId: "J3", dance: "C", ranking: { A: 1, B: 2 } },
      { judgeId: "J1", dance: "R", ranking: { A: 2, B: 1 } },
      { judgeId: "J2", dance: "R", ranking: { A: 1, B: 2 } },
      { judgeId: "J3", dance: "R", ranking: { A: 2, B: 1 } },
      { judgeId: "J1", dance: "S", ranking: { A: 3, B: 3 } },
      { judgeId: "J2", dance: "S", ranking: { A: 3, B: 3 } },
      { judgeId: "J3", dance: "S", ranking: { A: 3, B: 3 } },
    ];
    // total A = 1+2+1+2+1+2+3+3+3 = 18 ; total B = 2+1+2+1+2+1+3+3+3 = 18
    const res = computeRule11(cells, ["A", "B"]);
    expect(res[0]).toEqual({ place: 1, bibs: ["A", "B"], tied: true });
  });
});

// ---------------------------------------------------------------------------
// UTIL
// ---------------------------------------------------------------------------

describe("util ronde & poin", () => {
  it("suggestQuota: Final otomatis 6 besar", () => {
    expect(suggestQuota("Final", 24)).toBe(6);
    expect(suggestQuota("Final", 4)).toBe(4);
    expect(suggestQuota("Penyisihan", 25)).toBe(13);
    expect(suggestQuota("Semi Final", 9)).toBe(5);
  });

  it("nextRoundType mengikuti urutan 4 ronde", () => {
    expect(nextRoundType("Penyisihan")).toBe("Perempat Final");
    expect(nextRoundType("Perempat Final")).toBe("Semi Final");
    expect(nextRoundType("Semi Final")).toBe("Final");
    expect(nextRoundType("Final")).toBeNull();
  });

  it("poin final default 7-5-4-3-2-1", () => {
    expect(DEFAULT_POINTS_TABLE).toEqual([7, 5, 4, 3, 2, 1]);
    expect(pointsForPlace(1)).toBe(7);
    expect(pointsForPlace(6)).toBe(1);
    expect(pointsForPlace(7)).toBe(0);
    expect(pointsForPlace(2, [10, 8, 6])).toBe(8);
  });
});
