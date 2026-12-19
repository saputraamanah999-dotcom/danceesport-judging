/**
 * V3.3 — Logika OTOMATISASI RONDE (murni, tanpa dependensi Firebase; bisa diuji Vitest).
 *
 * Dua saklar yang dikelola operator (kartu "Otomatisasi Ronde" di tab Ronde & Eliminasi):
 * 1. GUGUR OTOMATIS (events/{eid}.autoEliminate):
 *    ronde closed + semua suara lengkap -> eliminasi dieksekusi otomatis
 *    (peserta di bawah kuota — termasuk yang tidak mendapat nilai/tanda sama sekali —
 *    langsung ditandai GUGUR, tanpa klik "Eksekusi Eliminasi").
 * 2. LANJUTKAN OTOMATIS (events/{eid}.autoAdvance):
 *    semua juri aktif selesai mengirim -> ronde otomatis DITUTUP -> diolah
 *    (eliminasi bila gugur otomatis aktif, kalau tidak semua peserta aktif lanjut)
 *    -> ronde berikutnya dibuat -> GO-LIVE otomatis sehingga semua tablet juri
 *    langsung pindah ke ronde baru (perempat final, semi final, dst.) tanpa refresh.
 *
 * Otomatisasi dieksekusi oleh mesin kecil di perangkat operator (AutomationRunner)
 * selama halaman operator terbuka — paket Spark tidak punya Cloud Functions.
 */

export interface AutomationJudge {
  id: string;
  name: string;
  active: boolean;
  /** Kategori yang BOLEH dinilai; kosong/tidak ada = semua kategori. */
  allowedCategories?: string[];
}

export interface AutomationVoteRef {
  judgeId: string;
  dance: string;
}

export interface AutomationState {
  /** Juri aktif yang berhak menilai kategori ini. */
  eligibleJudges: AutomationJudge[];
  /** Jumlah sel nilai yang wajib masuk (juri aktif x dansa). */
  expected: number;
  /** Jumlah sel nilai yang sudah masuk. */
  received: number;
  /** Sel yang belum masuk. */
  missing: AutomationVoteRef[];
  /**
   * true = semua syarat terpenuhi: ada juri berhak, ada peserta aktif, ada dansa,
   * dan seluruh sel nilai sudah masuk — otomatisasi boleh jalan.
   */
  complete: boolean;
}

/** Juri yang berhak menilai kategori tertentu: aktif + lolos batasan allowedCategories. */
export function judgesForCategory(judges: AutomationJudge[], categoryId: string | null): AutomationJudge[] {
  return judges.filter(
    (j) =>
      j.active &&
      !(Array.isArray(j.allowedCategories) && j.allowedCategories.length > 0 && !j.allowedCategories.includes(categoryId ?? ""))
  );
}

/**
 * Cek kesiapan otomatisasi pada ronde aktif: apakah SEMUA juri berhak sudah mengirim
 * nilai untuk SEMUA dansa kategori aktif.
 */
export function evaluateAutomation(input: {
  dances: string[];
  judges: AutomationJudge[];
  votes: AutomationVoteRef[];
  categoryId: string | null;
  /** Jumlah peserta berstatus aktif pada kategori ini (harus >= 1). */
  activeParticipants: number;
}): AutomationState {
  const { dances, judges, votes, categoryId, activeParticipants } = input;
  const eligibleJudges = judgesForCategory(judges, categoryId);

  const missing: AutomationVoteRef[] = [];
  for (const j of eligibleJudges) {
    for (const d of dances) {
      const found = votes.some((v) => v.judgeId === j.id && v.dance === d);
      if (!found) missing.push({ judgeId: j.id, dance: d });
    }
  }

  const expected = eligibleJudges.length * dances.length;
  const received = expected - missing.length;
  const complete =
    eligibleJudges.length > 0 && dances.length > 0 && activeParticipants > 0 && missing.length === 0;

  return { eligibleJudges, expected, received, missing, complete };
}
