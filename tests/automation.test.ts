/**
 * Tes unit logika otomatisasi ronde (V3.3):
 * - judgesForCategory: filter juri aktif + batasan kategori tugas
 * - evaluateAutomation: pemicu "semua juri selesai -> lanjut otomatis"
 */
import { describe, expect, it } from "vitest";
import { evaluateAutomation, judgesForCategory } from "../src/lib/automation";

const judges = [
  { id: "j1", name: "Yudi", active: true },
  { id: "j2", name: "Yanto", active: true },
  { id: "j3", name: "Herman", active: false }, // nonaktif
  { id: "j4", name: "Punya", active: true, allowedCategories: ["catLain"] }, // tugas beda kategori
];

describe("judgesForCategory", () => {
  it("hanya juri aktif yang lolos", () => {
    const out = judgesForCategory(judges, "catA");
    expect(out.map((j) => j.id)).toEqual(["j1", "j2"]);
  });

  it("juri dengan allowedCategories tidak lolos di kategori lain", () => {
    const out = judgesForCategory(judges, "catA");
    expect(out.find((j) => j.id === "j4")).toBeUndefined();
  });

  it("juri bertugas di kategori itu lolos", () => {
    const out = judgesForCategory(judges, "catLain");
    expect(out.map((j) => j.id)).toContain("j4");
  });

  it("allowedCategories kosong berarti semua kategori", () => {
    const out = judgesForCategory([{ id: "x", name: "X", active: true, allowedCategories: [] }], "catA");
    expect(out).toHaveLength(1);
  });
});

const base = {
  dances: ["C", "R"],
  judges,
  categoryId: "catA",
  activeParticipants: 10,
};

describe("evaluateAutomation", () => {
  it("belum lengkap saat belum ada suara", () => {
    const s = evaluateAutomation({ ...base, votes: [] });
    expect(s.complete).toBe(false);
    expect(s.expected).toBe(4); // 2 juri berhak x 2 dansa
    expect(s.received).toBe(0);
    expect(s.missing).toHaveLength(4);
  });

  it("lengkap saat semua juri berhak mengirim semua dansa", () => {
    const s = evaluateAutomation({
      ...base,
      votes: [
        { judgeId: "j1", dance: "C" },
        { judgeId: "j1", dance: "R" },
        { judgeId: "j2", dance: "C" },
        { judgeId: "j2", dance: "R" },
      ],
    });
    expect(s.complete).toBe(true);
    expect(s.missing).toHaveLength(0);
  });

  it("belum lengkap bila satu sel kurang", () => {
    const s = evaluateAutomation({
      ...base,
      votes: [
        { judgeId: "j1", dance: "C" },
        { judgeId: "j1", dance: "R" },
        { judgeId: "j2", dance: "C" },
      ],
    });
    expect(s.complete).toBe(false);
    expect(s.missing).toEqual([{ judgeId: "j2", dance: "R" }]);
  });

  it("suara juri nonaktif / beda tugas tidak dihitung", () => {
    const s = evaluateAutomation({
      ...base,
      votes: [
        { judgeId: "j1", dance: "C" },
        { judgeId: "j1", dance: "R" },
        { judgeId: "j2", dance: "C" },
        { judgeId: "j2", dance: "R" },
        { judgeId: "j3", dance: "C" }, // nonaktif
        { judgeId: "j4", dance: "C" }, // beda kategori
      ],
    });
    expect(s.complete).toBe(true);
  });

  it("tidak lengkap bila tidak ada juri berhak", () => {
    const s = evaluateAutomation({ ...base, judges: judges.filter((j) => !j.active), votes: [] });
    expect(s.complete).toBe(false);
    expect(s.expected).toBe(0);
  });

  it("tidak lengkap bila tidak ada peserta aktif", () => {
    const s = evaluateAutomation({ ...base, activeParticipants: 0, votes: [{ judgeId: "j1", dance: "C" }] });
    expect(s.complete).toBe(false);
  });

  it("tidak lengkap bila kategori tidak punya dansa", () => {
    const s = evaluateAutomation({ ...base, dances: [], votes: [] });
    expect(s.complete).toBe(false);
  });
});
