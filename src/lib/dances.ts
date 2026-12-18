/** Kode dansa yang tersedia (maks 5 per kategori). */
export const DANCE_CODES = ["C", "R", "S", "J", "PD", "W", "T", "SF", "QS", "VW"] as const;

export const DANCE_NAMES: Record<string, string> = {
  C: "Cha Cha",
  R: "Rumba",
  S: "Samba",
  J: "Jive",
  PD: "Pasodoble",
  W: "Waltz",
  T: "Tango",
  SF: "Slow Foxtrot",
  QS: "Quickstep",
  VW: "Viennese Waltz",
};

export const MAX_DANCES = 5;

export function danceName(code: string): string {
  return DANCE_NAMES[code] ?? code;
}
