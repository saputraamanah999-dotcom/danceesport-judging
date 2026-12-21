"use client";

import { useMemo } from "react";
import { useEventData } from "@/lib/eventContext";
import { compareParticipants } from "@/lib/normalize";
import { evaluateAutomation, judgesForCategory } from "@/lib/automation";
import { panelJudgeFilter } from "@/lib/judgeActions";

/** Monitor live: tabel juri x peserta realtime (draft vs terkirim). */
export default function MonitorTab() {
  const { event, judges, panels, participants, votes, drafts, activeCategory, activeRound } = useEventData();

  const dances = activeCategory?.dances ?? [];
  // v4.1.0: kategori dgn panel -> monitor hanya menampilkan anggota panel tsb
  const sortedJudges = useMemo(() => {
    const panelIds = panelJudgeFilter(activeCategory, panels);
    const base = panelIds ? judges.filter((j) => panelIds.includes(j.id)) : judges;
    return [...base].sort((a, b) => a.order - b.order);
  }, [judges, panels, activeCategory]);
  // Hanya peserta AKTIF yang dipantau/dihitung (sama dengan tablet juri & hasil)
  const sortedParts = useMemo(
    () => participants.filter((p) => p.status === "active").sort(compareParticipants),
    [participants]
  );

  // V3.3: status otomatisasi & progres menuju lanjut otomatis
  const autoState = useMemo(() => {
    if (!activeCategory || !activeRound) return null;
    return evaluateAutomation({
      dances,
      judges: judges.map((j) => ({ id: j.id, name: j.name, active: j.active, allowedCategories: j.allowedCategories })),
      votes: votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance })),
      categoryId: activeCategory.id,
      activeParticipants: participants.filter((p) => p.status === "active").length,
    });
  }, [activeCategory, activeRound, dances, judges, votes, participants]);
  const autoAdvanceOn = event?.autoAdvance === true;
  const autoEliminateOn = event?.autoEliminate === true;
  const eligibleCount = autoState ? judgesForCategory(autoState.eligibleJudges, activeCategory?.id ?? null).length : 0;

  if (!activeRound || !activeCategory) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        Aktifkan kategori & ronde terlebih dahulu (tab Ronde &amp; Eliminasi) untuk memantau juri realtime.
      </div>
    );
  }

  const cellState = (judgeId: string, dance: string, bib: string): "vote" | "draft" | "none" => {
    const v = votes.find((x) => x.judgeId === judgeId && x.dance === dance);
    if (v) {
      if (activeRound.type === "Final") return v.ranking?.[bib] != null ? "vote" : "none";
      return (v.recall ?? []).includes(bib) ? "vote" : "none";
    }
    const d = drafts.find((x) => x.judgeId === judgeId && x.dance === dance);
    if (d) {
      if (activeRound.type === "Final") return d.ranking?.[bib] != null ? "draft" : "none";
      return (d.recall ?? []).includes(bib) ? "draft" : "none";
    }
    return "none";
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-extrabold text-slate-900">
            Monitor — {activeCategory.name} · Ronde {activeRound.index} {activeRound.type}
          </h2>
          {autoEliminateOn && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-extrabold text-emerald-800">⚙️ Gugur otomatis: ON</span>
          )}
          {autoAdvanceOn && (
            <span className="rounded-full bg-brand-100 px-2.5 py-1 text-[10px] font-extrabold text-brand-700">⚙️ Lanjutkan otomatis: ON</span>
          )}
        </div>
        {autoAdvanceOn && autoState && activeRound.status === "open" && (
          <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-extrabold ${autoState.complete ? "bg-emerald-50 text-emerald-800" : "bg-slate-50 text-slate-600"}`}>
            {autoState.complete
              ? "✅ Semua juri selesai — sistem otomatis menutup ronde, memproses gugur/batal, lalu langsung pindah ke ronde berikutnya..."
              : `⏳ Lanjut otomatis: menunggu suara ${autoState.received}/${autoState.expected} sel (juri ${eligibleCount} × dansa ${dances.length})`}
          </p>
        )}
        <p className="mt-1 text-xs text-slate-500">
          <span className="mr-3"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />terkirim</span>
          <span className="mr-3"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-blue-500" />draft</span>
          <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-slate-300" />belum</span>
          Realtime tanpa refresh.
        </p>
      </div>

      <div className="thin-scroll overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-card">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="border-b-2 border-slate-200 bg-slate-50">
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-extrabold uppercase text-slate-500">Juri</th>
              {sortedParts.map((p) => (
                <th key={p.id} className="px-2 py-2 font-mono font-extrabold text-slate-600">{p.bib}</th>
              ))}
              <th className="px-3 py-2 font-extrabold uppercase text-slate-500">Progres</th>
            </tr>
          </thead>
          <tbody>
            {sortedJudges.flatMap((j) =>
              dances.map((d, di) => {
                const v = votes.find((x) => x.judgeId === j.id && x.dance === d);
                const draft = drafts.find((x) => x.judgeId === j.id && x.dance === d);
                const submittedCount =
                  activeRound.type === "Final"
                    ? sortedParts.filter((p) => v?.ranking?.[p.bib] != null).length
                    : sortedParts.filter((p) => (v?.recall ?? []).includes(p.bib)).length;
                const draftCount =
                  activeRound.type === "Final"
                    ? sortedParts.filter((p) => draft?.ranking?.[p.bib] != null).length
                    : sortedParts.filter((p) => (draft?.recall ?? []).includes(p.bib)).length;
                const target = activeRound.type === "Final" ? sortedParts.length : activeRound.quota;
                return (
                  <tr key={`${j.id}_${d}`} className="border-b border-slate-100">
                    <td className="sticky left-0 z-10 bg-white px-3 py-2 text-left font-bold text-slate-700">
                      {di === 0 && <span>{j.name}</span>}
                      <span className="ml-2 font-mono text-[10px] font-extrabold text-slate-400">{d}</span>
                    </td>
                    {sortedParts.map((p) => {
                      const s = cellState(j.id, d, p.bib);
                      return (
                        <td key={p.id} className="px-2 py-1.5 text-center">
                          <span
                            className={`inline-block h-3 w-3 rounded-full ${
                              s === "vote" ? "bg-emerald-500" : s === "draft" ? "bg-blue-500" : "bg-slate-200"
                            }`}
                          />
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-center font-extrabold">
                      {v ? (
                        <span className="text-emerald-600">terkirim {submittedCount}/{target}</span>
                      ) : draft ? (
                        <span className="text-blue-600">draft {draftCount}/{target}</span>
                      ) : (
                        <span className="text-slate-400">belum mulai</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
            {sortedJudges.length === 0 && (
              <tr>
                <td colSpan={sortedParts.length + 2} className="px-3 py-8 text-center text-slate-500">
                  Belum ada juri terdaftar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
