/**
 * Test V3.1: logika pindah-posisi kategori (geser-drag & tombol ⇅ Posisi).
 * computeNewOrder harus mengembalikan susunan di mana `id` menempati
 * targetIndex pada SUSUNAN AKHIR (indeks dihitung setelah item asal dibuang).
 */
import { describe, expect, it } from "vitest";
import { computeNewOrder } from "../src/lib/operatorActions";
import type { WithId } from "../src/lib/types";

const item = (id: string, order: number): WithId<{ order: number }> => ({ id, order });

function makeList(n: number): WithId<{ order: number }>[] {
  return Array.from({ length: n }, (_, i) => item(`c${i}`, i));
}

const ids = (list: WithId<{ order: number }>[]) => list.map((x) => x.id);

describe("computeNewOrder (urutan kategori)", () => {
  it("geser ke atas: posisi 39 → 1", () => {
    const list = makeList(40);
    const next = computeNewOrder(list, "c39", 0);
    expect(ids(next)[0]).toBe("c39");
    expect(next.length).toBe(40);
    // urutan lain bergeser rapi
    expect(ids(next)[1]).toBe("c0");
    expect(ids(next)[39]).toBe("c38");
  });

  it("geser ke bawah: posisi 1 → tengah", () => {
    const list = makeList(5);
    const next = computeNewOrder(list, "c0", 2);
    expect(ids(next)).toEqual(["c1", "c2", "c0", "c3", "c4"]);
  });

  it("sisip sebelum target di bawah posisi asal", () => {
    const list = makeList(6);
    // pindah c1 tepat sebelum c4
    const next = computeNewOrder(list, "c1", 3);
    expect(ids(next)).toEqual(["c0", "c2", "c3", "c1", "c4", "c5"]);
  });

  it("sisip sesudah target di atas posisi asal", () => {
    const list = makeList(6);
    // pindah c4 tepat sesudah c1 → posisi akhir index 2
    const next = computeNewOrder(list, "c4", 2);
    expect(ids(next)).toEqual(["c0", "c1", "c4", "c2", "c3", "c5"]);
  });

  it("indeks di-lampirkan (clamp) ke rentang valid", () => {
    const list = makeList(3);
    expect(ids(computeNewOrder(list, "c2", 99))).toEqual(["c0", "c1", "c2"]);
    expect(ids(computeNewOrder(list, "c2", -5))).toEqual(["c2", "c0", "c1"]);
  });

  it("posisi sama / id tak dikenal → tak berubah", () => {
    const list = makeList(3);
    expect(ids(computeNewOrder(list, "c1", 1))).toEqual(["c0", "c1", "c2"]);
    expect(ids(computeNewOrder(list, "xx", 0))).toEqual(["c0", "c1", "c2"]);
  });
});
