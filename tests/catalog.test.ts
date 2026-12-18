/**
 * Test katalog kategori resmi (V2 bagian D):
 * - 116 baris sumber utuh (termasuk baris "Solo Dance Umum | C" yang berulang di dokumen).
 * - Semua kode dance valid & sesuai master dance.
 * - Ejaan asli dipertahankan: "Syncronize", "Solo Resing Star", dll — TIDAK boleh dinormalisasi.
 * - Pengelompokan: nama sama = satu kelompok multi-dance; jumlah baris per grup konsisten.
 */
import { describe, expect, it } from "vitest";
import { CATEGORY_CATALOG, CATEGORY_CATALOG_GROUPS, CATEGORY_CATALOG_ROW_COUNT } from "../src/lib/categoryCatalog";
import { DEFAULT_DANCES } from "../src/lib/dances";
import { normalizeName } from "../src/lib/normalize";

describe("categoryCatalog", () => {
  it("memuat seluruh baris sumber dokumen (116 baris)", () => {
    expect(CATEGORY_CATALOG.length).toBe(116);
    expect(CATEGORY_CATALOG_ROW_COUNT).toBe(116);
    // penomoran baris berurutan 1..116
    CATEGORY_CATALOG.forEach((r, i) => expect(r.line).toBe(i + 1));
  });

  it("memuat baris berulang 'Solo Dance Umum | C' dua kali (tidak dibuang)", () => {
    const dup = CATEGORY_CATALOG.filter((r) => r.name === "Solo Dance Umum" && r.dances.length === 1 && r.dances[0] === "C");
    expect(dup.length).toBe(2);
  });

  it("semua kode dance valid menurut master dance", () => {
    const valid = new Set(DEFAULT_DANCES.map((d) => d.code));
    for (const r of CATEGORY_CATALOG) {
      expect(r.dances.length).toBeGreaterThan(0);
      for (const d of r.dances) expect(valid.has(d)).toBe(true);
    }
  });

  it("ejaan asli dipertahankan (tanpa koreksi otomatis)", () => {
    const names = CATEGORY_CATALOG.map((r) => r.name);
    expect(names).toContain("Solo Resing Star"); // tidak diubah jadi "Rising Star"
    expect(names.filter((n) => n.startsWith("Syncronize")).length).toBeGreaterThan(0); // tidak jadi "Synchronize"
    expect(names).toContain("Syllabus U 7"); // tidak jadi "Silabus"
    expect(names).toContain("Rising Star"); // keduanya ada sebagai kategori berbeda
  });

  it("nama unik = 38 kelompok kategori multi-dance", () => {
    const uniqueNames = new Set(CATEGORY_CATALOG.map((r) => r.name));
    expect(CATEGORY_CATALOG_GROUPS.length).toBe(uniqueNames.size);
    expect(CATEGORY_CATALOG_GROUPS.length).toBe(38);
  });

  it("pengelompokan menjumlah baris dengan benar (contoh: Solo Amateur 2 baris = 10 dance unik)", () => {
    const soloAmateur = CATEGORY_CATALOG_GROUPS.find((g) => g.name === "Solo Amateur");
    expect(soloAmateur).toBeDefined();
    expect(soloAmateur!.lines.length).toBe(2);
    expect(soloAmateur!.dances.length).toBe(10);
    expect([...soloAmateur!.dances].sort().join(",")).toBe("C,J,PD,QS,R,S,SF,T,VW,W");
  });

  it("normalizedName grup tidak bentrok antar kategori berbeda yang seharusnya terpisah", () => {
    // "Rising Star" dan "Solo Rising Star" harus kategori terpisah
    const a = normalizeName("Rising Star");
    const b = normalizeName("Solo Rising Star");
    expect(a).not.toBe(b);
  });
});
