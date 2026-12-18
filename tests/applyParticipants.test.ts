/**
 * Test V3.2: logika "Terapkan peserta" antar kategori sejenis (nama sama, dance beda).
 * pickCopyableParticipants: idempoten — peserta dengan no. dada ATAU nama yang sudah
 * ada di kategori tujuan dilewati; nama dibandingkan dengan normalisasi.
 */
import { describe, expect, it } from "vitest";
import { pickCopyableParticipants } from "../src/lib/operatorActions";

describe("pickCopyableParticipants (Terapkan antar kategori sejenis)", () => {
  const source = [
    { bib: "00", name: "Jj" },
    { bib: "100", name: "yanto" },
    { bib: "22", name: "Budi" },
    { bib: "33", name: "alo" },
    { bib: "43", name: "Budi Santoso" },
  ];

  it("kategori tujuan kosong → semua disalin", () => {
    const res = pickCopyableParticipants(source, new Set(), new Set());
    expect(res.copiable.length).toBe(5);
    expect(res.skipped).toBe(0);
  });

  it("no. dada sudah ada di tujuan → dilewati", () => {
    const res = pickCopyableParticipants(source, new Set(["00", "100"]), new Set());
    expect(res.copiable.map((p) => p.bib)).toEqual(["22", "33", "43"]);
    expect(res.skipped).toBe(2);
  });

  it("nama sudah ada di tujuan (dinormalisasi) → dilewati meski no. dada beda", () => {
    // existingNames dibangun dengan normalizeName di pemanggil — set sudah ternormalisasi
    const res = pickCopyableParticipants(source, new Set(), new Set(["budi", "alo"]));
    expect(res.copiable.map((p) => p.bib)).toEqual(["00", "100", "43"]);
    expect(res.skipped).toBe(2);
  });

  it("duplikat DI DALAM sumber juga dilewati (nama sama muncul dua kali)", () => {
    const dup = [
      { bib: "1", name: "Ani" },
      { bib: "2", name: "ani" },
      { bib: "3", name: "Ani Putri" },
    ];
    const res = pickCopyableParticipants(dup, new Set(), new Set());
    expect(res.copiable.map((p) => p.bib)).toEqual(["1", "3"]);
    expect(res.skipped).toBe(1);
  });

  it("idempoten: dipanggil dua kali hasil kedua = nol disalin", () => {
    const first = pickCopyableParticipants(source, new Set(), new Set());
    const bibs = new Set(first.copiable.map((p) => p.bib));
    const names = new Set(first.copiable.map((p) => p.name));
    const second = pickCopyableParticipants(source, bibs, names);
    expect(second.copiable.length).toBe(0);
    expect(second.skipped).toBe(5);
  });
});
