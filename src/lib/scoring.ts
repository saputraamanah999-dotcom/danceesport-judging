/**
 * Logika penilaian (murni, tanpa dependensi Firebase) - bisa diuji dengan Vitest.
 *
 * - Ronde Penyisihan s/d Semi Final : RECALL. Skor peserta = jumlah tanda recall
 *   (dijumlah lintas juri x dansa untuk kategori multi-dansa).
 * - Final satu dansa                : Skating System Rule 10 (mayoritas tempat).
 * - Final multi-dansa               : Skating System Rule 11 (total tempat + pemutus seri
 *   mayoritas tempat agregat per tingkat).
 * Seri yang tidak bisa diputuskan dikembalikan sebagai grup seri (tied) - keputusan
 * akhir (loloskan semua / pilih manual) menjadi hak operator dan dicatat di audit.
 */
import type { RoundType } from "./types";

export interface VoteCell {
  judgeId: string;
  dance: string;
  recall?: string[];
  ranking?: Record<string, number>;
}

export const ROUND_ORDER: RoundType[] = ["Penyisihan", "Perempat Final", "Semi Final", "Final"];

export function nextRoundType(t: RoundType): RoundType | null {
  const i = ROUND_ORDER.indexOf(t);
  if (i < 0 || i >= ROUND_ORDER.length - 1) return null;
  return ROUND_ORDER[i + 1];
}

/** Kuota saran otomatis dari jumlah peserta. Final selalu 6 besar (atau lebih kecil bila peserta kurang). */
export function suggestQuota(type: RoundType, participantCount: number): number {
  if (type === "Final") return Math.min(6, Math.max(1, participantCount));
  return Math.max(1, Math.ceil(participantCount / 2));
}

// ---------------------------------------------------------------------------
// RECALL
// ---------------------------------------------------------------------------

/** Jumlah tanda recall per peserta (jumlah lintas juri x dansa). */
export function sumRecallMarks(cells: VoteCell[], bibs: string[]): Record<string, number> {
  const marks: Record<string, number> = {};
  for (const b of bibs) marks[b] = 0;
  for (const c of cells) {
    for (const b of c.recall ?? []) {
      if (b in marks) marks[b] += 1;
    }
  }
  return marks;
}

export interface RecallRow {
  bib: string;
  marks: number;
}

export interface RecallDecision {
  /** bibs yang sudah pasti lolos (di atas garis batas). */
  above: string[];
  /** bibs seri tepat di garis batas kuota (butuh keputusan operator bila melebihi sisa kuota). */
  tieBibs: string[];
  /** nilai tanda di garis batas. */
  cutoff: number;
  /** hasil terurut (marks desc, bib asc). */
  rows: RecallRow[];
  /** Set lolos final bila tidak ada seri yang butuh keputusan; null bila seri di batas kuota. */
  advancing: string[] | null;
}

export function computeRecallResults(cells: VoteCell[], bibs: string[]): RecallRow[] {
  const marks = sumRecallMarks(cells, bibs);
  return [...bibs]
    .map((b) => ({ bib: b, marks: marks[b] }))
    .sort((a, b) => b.marks - a.marks || a.bib.localeCompare(b.bib));
}

/**
 * Memutuskan garis batas kuota. Seri terjadi bila memasukkan semua bibs dengan
 * tanda == cutoff membuat jumlah lolos melebihi kuota.
 */
export function decideRecall(rows: RecallRow[], quota: number): RecallDecision {
  if (rows.length === 0) {
    return { above: [], tieBibs: [], cutoff: 0, rows, advancing: [] };
  }
  if (quota >= rows.length) {
    const all = rows.map((r) => r.bib);
    return { above: all, tieBibs: [], cutoff: rows[rows.length - 1].marks, rows, advancing: all };
  }
  const cutoff = rows[quota - 1].marks;
  const above = rows.filter((r) => r.marks > cutoff).map((r) => r.bib);
  const atCut = rows.filter((r) => r.marks === cutoff).map((r) => r.bib);
  if (above.length + atCut.length === quota) {
    // tepat mengisi kuota - tidak ada keputusan yang dibutuhkan
    return { above, tieBibs: [], cutoff, rows, advancing: [...above, ...atCut] };
  }
  // overflow: seri di garis batas butuh keputusan operator
  return { above, tieBibs: atCut, cutoff, rows, advancing: null };
}

// ---------------------------------------------------------------------------
// FINAL - SKATING SYSTEM
// ---------------------------------------------------------------------------

export interface FinalRow {
  place: number;
  bibs: string[];
  tied: boolean;
}

function countAtMost(places: number[], k: number): number {
  let n = 0;
  for (const p of places) if (p <= k) n += 1;
  return n;
}

/**
 * Rule 10 - Final satu dansa.
 * @param ranksByBib map bib -> array tempat per juri (1..N, unik per juri)
 * @param numJudges  jumlah juri
 *
 * Algoritme: untuk setiap tempat target p, cari mayoritas juri yang menempatkan
 * peserta pada p atau lebih baik. Mayoritas terbesar menang; bila seri mayoritas,
 * bandingkan tingkat p+1, p+2, ... di antara peserta yang seri. Bila habis tanpa
 * hasil, peserta bersama-sama mendapat tempat yang sama (dead heat).
 */
export function computeRule10(ranksByBib: Record<string, number[]>, numJudges: number): FinalRow[] {
  const bibs = Object.keys(ranksByBib);
  const N = bibs.length;
  const results: FinalRow[] = [];
  let remaining = [...bibs].sort((a, b) => a.localeCompare(b));
  let place = 1;

  while (remaining.length > 0) {
    let pool = [...remaining];
    let winner: string[] | null = null;
    for (let k = place; k <= N; k++) {
      const counts = pool.map((b) => ({ b, c: countAtMost(ranksByBib[b], k) }));
      const maxC = Math.max(...counts.map((x) => x.c));
      if (maxC <= numJudges / 2) continue; // belum ada mayoritas di tingkat ini
      const top = counts.filter((x) => x.c === maxC).map((x) => x.b);
      if (top.length === 1) {
        winner = top;
        break;
      }
      pool = top; // seri mayoritas -> turun ke tingkat berikutnya hanya di antara mereka
    }
    if (winner && winner.length === 1) {
      results.push({ place, bibs: winner, tied: false });
      remaining = remaining.filter((b) => b !== winner![0]);
      place += 1;
    } else {
      // tidak terputuskan: semua di pool berbagi tempat yang sama
      const group = pool.length > 0 ? pool : remaining;
      results.push({ place, bibs: [...group].sort((a, b) => a.localeCompare(b)), tied: true });
      place += group.length;
      remaining = remaining.filter((b) => !group.includes(b));
    }
  }
  return results;
}

/**
 * Rule 11 - Final multi-dansa.
 * @param cells sel nilai: per dansa per juri berisi ranking (bib -> tempat 1..N)
 *
 * Total peserta = jumlah tempat lintas dansa x juri (terkecil menang). Seri total
 * diputuskan dengan memindai tingkat tempat p = 1..N: hitung berapa sel (dansa x juri)
 * yang menempatkan peserta pada p atau lebih baik; mayoritas ( > setengah total sel)
 * bersaing; mayoritas terbesar menang; seri lanjut ke p berikutnya.
 */
export function computeRule11(cells: VoteCell[], bibs: string[]): FinalRow[] {
  if (bibs.length === 0) return [];
  const dances = Array.from(new Set(cells.map((c) => c.dance)));
  const judges = Array.from(new Set(cells.map((c) => c.judgeId)));
  const totalCells = Math.max(1, judges.length * dances.length);
  const half = totalCells / 2;

  const total: Record<string, number> = {};
  for (const b of bibs) total[b] = 0;
  for (const c of cells) {
    for (const b of bibs) {
      const p = c.ranking?.[b];
      if (typeof p === "number") total[b] += p;
    }
  }

  const sorted = [...bibs].sort((a, b) => total[a] - total[b] || a.localeCompare(b));
  const results: FinalRow[] = [];
  let i = 0;
  let place = 1;

  const cellsAtMost = (b: string, k: number): number => {
    let n = 0;
    for (const c of cells) {
      const p = c.ranking?.[b];
      if (typeof p === "number" && p <= k) n += 1;
    }
    return n;
  };

  while (i < sorted.length) {
    const value = total[sorted[i]];
    const group = sorted.filter((b) => total[b] === value);
    if (group.length === 1) {
      results.push({ place, bibs: group, tied: false });
      place += 1;
      i += 1;
      continue;
    }
    // Grup seri: pilih pemenang satu per satu dengan pemindaian mayoritas agregat.
    let rest = [...group];
    while (rest.length > 0) {
      let pool = [...rest];
      let winner: string[] | null = null;
      for (let k = 1; k <= bibs.length; k++) {
        const counts = pool.map((b) => ({ b, c: cellsAtMost(b, k) }));
        const maxC = Math.max(...counts.map((x) => x.c));
        if (maxC <= half) continue;
        const top = counts.filter((x) => x.c === maxC).map((x) => x.b);
        if (top.length === 1) {
          winner = top;
          break;
        }
        pool = top;
      }
      if (winner) {
        results.push({ place, bibs: winner, tied: false });
        rest = rest.filter((b) => b !== winner![0]);
        place += 1;
      } else {
        results.push({ place, bibs: [...rest].sort((a, b) => a.localeCompare(b)), tied: true });
        place += rest.length;
        rest = [];
      }
    }
    i += group.length;
  }
  return results;
}

/**
 * Hasil final gabungan untuk kategori kembar nama (groupKey sama):
 * poin dijumlahkan per nomor dada. Tabel poin default: tempat 1..6 = 7,5,4,3,2,1.
 */
export const DEFAULT_POINTS_TABLE = [7, 5, 4, 3, 2, 1];

export function pointsForPlace(place: number, pointsTable?: number[]): number {
  const table = pointsTable && pointsTable.length > 0 ? pointsTable : DEFAULT_POINTS_TABLE;
  return place >= 1 && place <= table.length ? table[place - 1] : 0;
}
