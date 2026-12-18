/**
 * KATALOG KATEGORI RESMI — sumber: dokumen "nama kategori.doc" (3 halaman, tabel Katagori/Dance).
 * 116 baris sumber (termasuk baris "Solo Dance Umum | C" yang berulang di dokumen — dipertahankan).
 * Ejaan asli dipertahankan persis ("Syncronize", "Solo Resing Star", "Pre Amateur", dll) —
 * perbaikan nama dilakukan manual lewat dashboard operator setelah impor (spesifikasi V2 bagian D).
 * Dipakai oleh: tombol "Impor dari Katalog" (tab Kategori) dan seed-firebase.js (katalog Firestore).
 */

export interface CatalogRow {
  /** Nomor baris sumber (1..116) untuk pelacakan audit. */
  line: number;
  name: string;
  dances: string[];
}

export const CATEGORY_CATALOG: CatalogRow[] = [
  { line: 1, name: 'Syllabus U 7', dances: ['C'] },
  { line: 2, name: 'Syllabus U 7', dances: ['R'] },
  { line: 3, name: 'Syllabus U 7', dances: ['J'] },
  { line: 4, name: 'Syllabus U 9', dances: ['C'] },
  { line: 5, name: 'Syllabus U 9', dances: ['R'] },
  { line: 6, name: 'Syllabus U 9', dances: ['J'] },
  { line: 7, name: 'Syllabus U 12', dances: ['C'] },
  { line: 8, name: 'Syllabus U 12', dances: ['R'] },
  { line: 9, name: 'Syllabus U 12', dances: ['J'] },
  { line: 10, name: 'Syllabus Umum', dances: ['C'] },
  { line: 11, name: 'Syllabus Umum', dances: ['R'] },
  { line: 12, name: 'Syllabus Umum', dances: ['J'] },
  { line: 13, name: 'Grup Syllabus U 10', dances: ['C'] },
  { line: 14, name: 'Grup Syllabus U 10', dances: ['R'] },
  { line: 15, name: 'Grup Syllabus U 10', dances: ['J'] },
  { line: 16, name: 'Grup Syllabus Umum', dances: ['C'] },
  { line: 17, name: 'Grup Syllabus Umum', dances: ['R'] },
  { line: 18, name: 'Grup Syllabus Umum', dances: ['J'] },
  { line: 19, name: 'Line Dancesport Lama U 10', dances: ['C'] },
  { line: 20, name: 'Line Dancesport Lama U 13', dances: ['C'] },
  { line: 21, name: 'Line Dancesport Lama Umum', dances: ['C'] },
  { line: 22, name: 'Line Dancesport Lama U 10', dances: ['J'] },
  { line: 23, name: 'Line Dancesport Lama U 13', dances: ['J'] },
  { line: 24, name: 'Line Dancesport Lama Umum', dances: ['J'] },
  { line: 25, name: 'Line Dancesport U 10', dances: ['C', 'J'] },
  { line: 26, name: 'Line Dancesport U 13', dances: ['C', 'J'] },
  { line: 27, name: 'Line Dancesport Umum', dances: ['C', 'J'] },
  { line: 28, name: 'Line Dancesport U 10', dances: ['S', 'R'] },
  { line: 29, name: 'Line Dancesport U 13', dances: ['S', 'R'] },
  { line: 30, name: 'Line Dancesport Umum', dances: ['S', 'R'] },
  { line: 31, name: 'Line Dancesport U 10 2026', dances: ['C'] },
  { line: 32, name: 'Line Dancesport U 13 2026', dances: ['C'] },
  { line: 33, name: 'Line Dancesport Umum 2026', dances: ['C'] },
  { line: 34, name: 'Line Dancesport U 10 2026', dances: ['S'] },
  { line: 35, name: 'Line Dancesport U 13 2026', dances: ['S'] },
  { line: 36, name: 'Line Dancesport Umum 2026', dances: ['S'] },
  { line: 37, name: 'Solo Novice A', dances: ['C', 'J'] },
  { line: 38, name: 'Solo Dance U 10', dances: ['C'] },
  { line: 39, name: 'Solo Dance U 12', dances: ['C'] },
  { line: 40, name: 'Solo Dance Umum', dances: ['C'] },
  { line: 41, name: 'Solo Dance U 12', dances: ['S'] },
  { line: 42, name: 'Solo Dance Umum', dances: ['S'] },
  { line: 43, name: 'Solo Novice B', dances: ['S', 'R'] },
  { line: 44, name: 'Solo Dance Umum', dances: ['R'] },
  { line: 45, name: 'Solo Pre Amateur', dances: ['C', 'R', 'J'] },
  { line: 46, name: 'Solo Dance U 12', dances: ['PD'] },
  { line: 47, name: 'Solo Dance Umum', dances: ['PD'] },
  { line: 48, name: 'Solo Rising Star', dances: ['C', 'S', 'R', 'J'] },
  { line: 49, name: 'Solo Dance U 10', dances: ['J'] },
  { line: 50, name: 'Solo Dance U 12', dances: ['J'] },
  { line: 51, name: 'Solo Dance Umum', dances: ['J'] },
  { line: 52, name: 'Solo Amateur', dances: ['C', 'S', 'R', 'PD', 'J'] },
  { line: 53, name: 'Syncronize U 10', dances: ['C'] },
  { line: 54, name: 'Syncronize U 12', dances: ['C', 'J'] },
  { line: 55, name: 'Syncronize U Umum', dances: ['C', 'J'] },
  { line: 56, name: 'Syncronize U 12 2026', dances: ['C'] },
  { line: 57, name: 'Syncronize U Umum 2026', dances: ['C'] },
  { line: 58, name: 'Syncronize U 10', dances: ['J'] },
  { line: 59, name: 'Syncronize U 12', dances: ['S', 'R'] },
  { line: 60, name: 'Syncronize U Umum', dances: ['S', 'R'] },
  { line: 61, name: 'Syncronize U 12 2026', dances: ['S'] },
  { line: 62, name: 'Syncronize U Umum 2026', dances: ['S'] },
  { line: 63, name: 'Novice A', dances: ['C', 'J'] },
  { line: 64, name: 'FFA', dances: ['C'] },
  { line: 65, name: 'Junior U 14', dances: ['C'] },
  { line: 66, name: 'FFA', dances: ['S'] },
  { line: 67, name: 'Junior U 14', dances: ['S'] },
  { line: 68, name: 'Novice B', dances: ['S', 'R'] },
  { line: 69, name: 'FFA', dances: ['R'] },
  { line: 70, name: 'Junior U 14', dances: ['R'] },
  { line: 71, name: 'FFA', dances: ['J'] },
  { line: 72, name: 'Junior U 14', dances: ['J'] },
  { line: 73, name: 'Pre Amateur', dances: ['C', 'R', 'J'] },
  { line: 74, name: 'Solo Novice A', dances: ['W', 'QS'] },
  { line: 75, name: 'Solo Dance U 10', dances: ['W'] },
  { line: 76, name: 'Solo Dance U 12', dances: ['W'] },
  { line: 77, name: 'Solo Dance Umum', dances: ['W'] },
  { line: 78, name: 'Solo Novice B', dances: ['T', 'SF'] },
  { line: 79, name: 'Solo Dance U 10', dances: ['T'] },
  { line: 80, name: 'Solo Dance U 12', dances: ['T'] },
  { line: 81, name: 'Solo Dance Umum', dances: ['T'] },
  { line: 82, name: 'Solo Pre Amateur', dances: ['W', 'T', 'QS'] },
  { line: 83, name: 'Solo Dance U 12', dances: ['SF'] },
  { line: 84, name: 'Solo Dance Umum', dances: ['SF'] },
  { line: 85, name: 'Solo Dance U 12', dances: ['VW'] },
  { line: 86, name: 'Solo Dance Umum', dances: ['VW'] },
  { line: 87, name: 'Solo Resing Star', dances: ['W', 'T', 'SF', 'QS'] },
  { line: 88, name: 'Solo Dance U 10', dances: ['QS'] },
  { line: 89, name: 'Solo Dance U 12', dances: ['QS'] },
  { line: 90, name: 'Solo Dance Umum', dances: ['QS'] },
  { line: 91, name: 'Solo Amateur', dances: ['W', 'T', 'SF', 'VW', 'QS'] },
  { line: 92, name: 'Novice A', dances: ['W', 'QS'] },
  { line: 93, name: 'Syncronize U 12', dances: ['W'] },
  { line: 94, name: 'Syncronize Umum', dances: ['W'] },
  { line: 95, name: 'Novice B', dances: ['T', 'SF'] },
  { line: 96, name: 'Syncronize U 12', dances: ['QS'] },
  { line: 97, name: 'Syncronize Umum', dances: ['QS'] },
  { line: 98, name: 'FFA', dances: ['W'] },
  { line: 99, name: 'FFA', dances: ['T'] },
  { line: 100, name: 'Junior U 14', dances: ['W'] },
  { line: 101, name: 'Junior U 14', dances: ['T'] },
  { line: 102, name: 'Syncronize U 12 2026', dances: ['W'] },
  { line: 103, name: 'Syncronize Umum 2026', dances: ['W'] },
  { line: 104, name: 'FFA', dances: ['SF'] },
  { line: 105, name: 'FFA', dances: ['VW'] },
  { line: 106, name: 'Junior U 14', dances: ['SF'] },
  { line: 107, name: 'FFA', dances: ['QS'] },
  { line: 108, name: 'Junior U 14', dances: ['QS'] },
  { line: 109, name: 'Syncronize U 12 2026', dances: ['T'] },
  { line: 110, name: 'Syncronize Umum 2026', dances: ['T'] },
  { line: 111, name: 'Pre Amateur', dances: ['W', 'T', 'QS'] },
  { line: 112, name: 'Rising Star', dances: ['W', 'T', 'SF', 'QS'] },
  { line: 113, name: 'Rising Star', dances: ['C', 'S', 'R', 'J'] },
  { line: 114, name: 'Amateur', dances: ['W', 'T', 'SF', 'VW', 'QS'] },
  { line: 115, name: 'Amateur', dances: ['C', 'S', 'R', 'PD', 'J'] },
  { line: 116, name: 'Solo Dance Umum', dances: ['C'] },
];

export const CATEGORY_CATALOG_ROW_COUNT = CATEGORY_CATALOG.length;

/** Kelompok katalog: nama kategori yang sama digabung (rangkaian satu perlombaan). */
export interface CatalogGroup {
  name: string;
  dances: string[];
  lines: number[];
}

export const CATEGORY_CATALOG_GROUPS: CatalogGroup[] = (() => {
  const map = new Map<string, CatalogGroup>();
  for (const row of CATEGORY_CATALOG) {
    const g = map.get(row.name) ?? { name: row.name, dances: [], lines: [] };
    for (const d of row.dances) if (!g.dances.includes(d)) g.dances.push(d);
    g.lines.push(row.line);
    map.set(row.name, g);
  }
  return [...map.values()];
})();

export const CATEGORY_CATALOG_GROUP_COUNT = CATEGORY_CATALOG_GROUPS.length;
