import { describe, expect, it } from "vitest";
import { compareBibs, compareParticipants } from "../src/lib/normalize";
import { computeRecallResults } from "../src/lib/scoring";

describe("compareBibs — urutan nomor dada numerik", () => {
  it("mengurutkan 1,2,3,…,10,42 (bukan 1,10,2)", () => {
    const bibs = ["10", "1", "42", "2", "9", "21"];
    expect([...bibs].sort(compareBibs)).toEqual(["1", "2", "9", "10", "21", "42"]);
  });

  it("menaruh bib angka sebelum bib non-angka", () => {
    expect([...["A1", "2", "1"]].sort(compareBibs)).toEqual(["1", "2", "A1"]);
  });

  it("bib non-angka diurutkan teks", () => {
    expect([...["B", "A"]].sort(compareBibs)).toEqual(["A", "B"]);
  });

  it("bib dengan nol di depan tetap stabil (urut teks)", () => {
    expect([...["042", "42", "7"]].sort(compareBibs)).toEqual(["7", "42", "042"]);
  });
});

describe("compareParticipants — tahan order hilang/NaN", () => {
  it("urut order bila lengkap", () => {
    const list = [
      { bib: "9", order: 3 },
      { bib: "1", order: 1 },
      { bib: "5", order: 2 },
    ];
    expect([...list].sort(compareParticipants).map((p) => p.bib)).toEqual(["1", "5", "9"]);
  });

  it("fallback ke bib numerik bila order hilang/NaN", () => {
    const list = [
      { bib: "10", order: NaN },
      { bib: "2", order: undefined as unknown as number },
      { bib: "1", order: 7 },
    ];
    expect([...list].sort(compareParticipants).map((p) => p.bib)).toEqual(["1", "2", "10"]);
  });
});

describe("computeRecallResults — hasil tak lagi 1,10,2", () => {
  it("urutan baris hasil numerik saat tanda sama", () => {
    const rows = computeRecallResults(
      [{ judgeId: "j1", dance: "R", recall: [] }],
      ["10", "1", "2"]
    );
    expect(rows.map((r) => r.bib)).toEqual(["1", "2", "10"]);
  });
});
