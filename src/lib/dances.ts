/**
 * Master dance (spesifikasi V2 bagian E).
 * Master global = daftar kode standar; tiap event punya salinan di events/{eid}/dances/{code}
 * yang bisa diaktifkan/nonaktifkan, diganti namanya, diurutkan, dan ditambah oleh operator.
 */

export interface DanceDef {
  code: string;
  name: string;
}

/** Daftar kode dance wajib sesuai dokumen sumber (nama mengikuti tabel spesifikasi V2-E). */
export const DEFAULT_DANCES: DanceDef[] = [
  { code: "C", name: "Cha Cha" },
  { code: "R", name: "Rumba" },
  { code: "S", name: "Samba" },
  { code: "J", name: "Jive" },
  { code: "PD", name: "Paso Doble" },
  { code: "W", name: "Waltz" },
  { code: "T", name: "Tango" },
  { code: "SF", name: "Slow Foxtrot" },
  { code: "QS", name: "Quickstep" },
  { code: "VW", name: "Viennese Waltz" },
];

export const DANCE_CODES = DEFAULT_DANCES.map((d) => d.code) as readonly string[];

export const DANCE_NAMES: Record<string, string> = Object.fromEntries(
  DEFAULT_DANCES.map((d) => [d.code, d.name])
);

/** Batas maksimum dance per kategori (dapat ditambah; jangan dikunci permanen). */
export const MAX_DANCES = 10;

export function danceName(code: string): string {
  return DANCE_NAMES[code] ?? code;
}

/** Validasi kode dance kustom: huruf besar/angka, 1-6 karakter, tidak bentrok titik/slash. */
export function isValidCustomDanceCode(code: string): boolean {
  return /^[A-Z0-9]{1,6}$/.test(code.trim().toUpperCase());
}
