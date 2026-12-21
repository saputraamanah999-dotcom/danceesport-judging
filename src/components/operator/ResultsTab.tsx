"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { sb, sbErrorText, mapVote, mapRound, mapParticipant, mapPublished, isClient } from "@/lib/supabase";
import { useEventData } from "@/lib/eventContext";
import { computeRecallResults, computeRule10, computeRule11, pointsForPlace } from "@/lib/scoring";
import { unlockVote, resetJudgeVotes, editJudgeVote, publishResults, unpublishResults, setActiveRound } from "@/lib/operatorActions";
import { panelJudgeFilter } from "@/lib/judgeActions";
import { buildCsv, downloadText, copyToClipboard } from "@/lib/csv";
import { openPrintReport, downloadExcel, type PrintReportMeta } from "@/lib/printReport";
import { useModal } from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { compareBibs, compareParticipants } from "@/lib/normalize";
import { friendlyError } from "@/lib/errors";
import { buildZip, strToU8, downloadBlob, type ZipEntry } from "@/lib/zip";
import type { EventDoc, PublishedDoc, RoundDoc, VoteDoc, CategoryDoc, ParticipantDoc, WithId } from "@/lib/types";

export default function ResultsTab({ actor }: { actor: string }) {
  const { eventId, event, categories, judges, panels, activeCategory, bump } = useEventData();
  const modal = useModal();
  const toast = useToast();

  const [selCat, setSelCat] = useState("");
  useEffect(() => {
    if (!selCat && activeCategory) setSelCat(activeCategory.id);
  }, [activeCategory, selCat]);

  // DATA PER KATEGORI TERPILIH — JANGAN memakai ronde/peserta kategori aktif
  // dari context: itulah penyebab hasil kategori A bocor ke kategori B (laporan
  // 20/12: bib & skor sama di semua kategori, dropdown ronde tidak per kategori).
  const [catRounds, setCatRounds] = useState<WithId<RoundDoc>[]>([]);
  const [catParticipants, setCatParticipants] = useState<WithId<ParticipantDoc>[]>([]);
  const [catLoading, setCatLoading] = useState(false);
  const [selRound, setSelRound] = useState("");

  useEffect(() => {
    setCatRounds([]);
    setCatParticipants([]);
    setSelRound("");
    if (!eventId || !selCat || !isClient) return;
    const db = sb();
    let alive = true;
    setCatLoading(true);
    (async () => {
      const [r, p] = await Promise.all([
        db.from("rounds").select("*").eq("category_id", selCat).order("index"),
        db.from("participants").select("*").eq("category_id", selCat).eq("deleted", false).order("ord"),
      ]);
      if (!alive) return;
      if (r.error) console.warn(sbErrorText(r.error));
      if (p.error) console.warn(sbErrorText(p.error));
      const rs = ((r.data ?? []) as Record<string, unknown>[]).map(mapRound) as WithId<RoundDoc>[];
      const ps = ((p.data ?? []) as Record<string, unknown>[]).map(mapParticipant) as WithId<ParticipantDoc>[];
      setCatRounds(rs);
      setCatParticipants(ps);
      setCatLoading(false);
      // Ronde bawaan kategori INI: yang open/live, kalau tidak ada -> ronde pertama.
      setSelRound((prev) => {
        if (prev && rs.some((x) => x.id === prev)) return prev;
        const act = rs.find((x) => x.status === "open");
        return act?.id ?? rs[0]?.id ?? "";
      });
    })();
    return () => { alive = false; };
  }, [eventId, selCat, bump.rounds ?? 0, bump.participants ?? 0]);

  const cat = categories.find((c) => c.id === selCat) ?? null;
  const round = catRounds.find((r) => r.id === selRound) ?? null;
  const dances = cat?.dances ?? [];

  // Suara utk (kategori TERPILIH, ronde TERPILIH). Dikosongkan INSTAN saat
  // pilihan berganti — hasil lama tidak pernah sempat tampil (sumber "hang/blank").
  const [votes, setVotes] = useState<WithId<VoteDoc>[]>([]);
  const [votesLoading, setVotesLoading] = useState(false);
  const votesReq = useRef(0);
  useEffect(() => {
    setVotes([]);
    const req = ++votesReq.current;
    if (!eventId || !selCat || !selRound || !isClient) { setVotesLoading(false); return; }
    setVotesLoading(true);
    const db = sb();
    void (async () => {
      const { data, error } = await db.from("votes").select("*").eq("category_id", selCat).eq("round_id", selRound);
      if (req !== votesReq.current) return; // respons basi — pilihan sudah berganti (race guard)
      setVotesLoading(false);
      if (error) { console.warn(sbErrorText(error)); return; }
      setVotes(((data ?? []) as Record<string, unknown>[]).map(mapVote));
    })();
  }, [eventId, selCat, selRound]);
  // Realtime (bump): muat ulang TANPA mengosongkan tampilan (tanpa flash).
  useEffect(() => {
    if (!eventId || !selCat || !selRound || !isClient) return;
    const req = ++votesReq.current;
    void sb().from("votes").select("*").eq("category_id", selCat).eq("round_id", selRound)
      .then(({ data, error }: { data: Record<string, unknown>[] | null; error: { message: string } | null }) => {
        if (req !== votesReq.current) return;
        if (error) { console.warn(sbErrorText(error)); return; }
        setVotes((data ?? []).map(mapVote));
      });
  }, [bump.votes ?? 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const participantName = (bib: string) => catParticipants.find((p) => p.bib === bib)?.name ?? bib;

  // ---------------- hasil ----------------
  const recallRows = useMemo(() => {
    if (!round || round.type === "Final" || votes.length === 0) return [];
    const activeBibs = catParticipants.filter((p) => p.status === "active").map((p) => p.bib);
    const cells = votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance, recall: v.recall ?? [] }));
    return computeRecallResults(cells, activeBibs);
  }, [round, votes, catParticipants]);

  const finalRows = useMemo(() => {
    // Tanpa suara: JANGAN hitung peringkat (Rule 10/11 dgn 0 juri menghasilkan
    // semua tempat 1 "seri" — persis keluhan "semua 1 (seri)").
    if (!round || round.type !== "Final" || votes.length === 0) return [];
    const activeBibs = catParticipants.filter((p) => p.status === "active").map((p) => p.bib);
    const cells = votes.map((v) => ({ judgeId: v.judgeId, dance: v.dance, ranking: v.ranking ?? {} }));
    if (dances.length === 1) {
      const ranksByBib: Record<string, number[]> = {};
      for (const b of activeBibs) ranksByBib[b] = [];
      for (const v of votes) {
        for (const b of activeBibs) {
          const p = v.ranking?.[b];
          if (typeof p === "number") ranksByBib[b].push(p);
        }
      }
      return computeRule10(ranksByBib, Object.values(ranksByBib)[0]?.length ?? 0);
    }
    return computeRule11(cells, activeBibs);
  }, [round, votes, catParticipants, dances.length]);

  const judgeName = (id: string) => judges.find((j) => j.id === id)?.name ?? id;

  // ---------------- aksi ----------------
  const doUnlock = async (v: WithId<VoteDoc>) => {
    const ok = await modal.confirm({
      title: "Buka kunci kiriman?",
      message: `Juri ${judgeName(v.judgeId)} dansa ${v.dance} bisa mengubah nilainya lagi.`,
      confirmLabel: "Buka",
    });
    if (!ok) return;
    await unlockVote(actor, eventId, selCat, selRound, v.id, v.judgeId, v.dance);
    toast("success", "Kiriman dibuka");
  };

  const doEditVote = async (v: WithId<VoteDoc>) => {
    if (v.locked) {
      const ok = await modal.confirm({ title: "Kiriman terkunci", message: "Buka kunci otomatis sebelum edit?", confirmLabel: "Buka & Edit" });
      if (!ok) return;
      await unlockVote(actor, eventId, selCat, selRound, v.id, v.judgeId, v.dance);
    }
    let patch: { recall?: string[]; ranking?: Record<string, number> } = {};
    if (round?.type === "Final") {
      const input = await modal.prompt({
        title: `Edit Skor — ${judgeName(v.judgeId)} dansa ${v.dance}`,
        message: "Satu baris per peserta, format: bib=rank. Contoh:\n101=1\n102=2",
        initial: Object.entries(v.ranking ?? {}).map(([b, r]) => `${b}=${r}`).join("\n"),
        multiline: true,
      });
      if (!input) return;
      const ranking: Record<string, number> = {};
      for (const line of input.split(/\r?\n/)) {
        const m = line.trim().match(/^([^=]+)=(\d+)$/);
        if (m) ranking[m[1].trim()] = parseInt(m[2], 10);
      }
      patch = { ranking };
    } else {
      const input = await modal.prompt({
        title: `Edit Recall — ${judgeName(v.judgeId)} dansa ${v.dance}`,
        message: "Nomor dada yang di-recall, pisah koma.",
        initial: (v.recall ?? []).join(","),
      });
      if (input === null) return;
      patch = { recall: input.split(",").map((s) => s.trim()).filter(Boolean) };
    }
    const reason = await modal.prompt({ title: "Alasan Edit", message: "Alasan WAJIB diisi dan tercatat di audit log." });
    if (!reason?.trim()) return toast("warn", "Edit dibatalkan: alasan kosong");
    try {
      await editJudgeVote(actor, eventId, selCat, selRound, v.id, v.judgeId, v.dance, patch, reason);
      toast("success", "Skor diedit (tercatat di audit)");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const doResetJudge = async (judgeId: string) => {
    const ok = await modal.confirm({
      title: `Reset suara ${judgeName(judgeId)}?`,
      message: "Semua draft & kiriman juri ini pada ronde ini dihapus. Juri memilih ulang dari nol.",
      danger: true,
      confirmLabel: "Reset",
    });
    if (!ok) return;
    try {
      await resetJudgeVotes(actor, eventId, selCat, selRound, judgeId, judgeName(judgeId), dances);
      toast("success", "Suara juri direset");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const buildResultRowsForCsv = () => {
    const header = ["Peringkat", "No. Dada", "Nama", round?.type === "Final" ? "Total/Rule" : "Tanda Recall", "Seri"];
    const rows: (string | number)[][] = [header];
    if (round?.type === "Final") {
      for (const r of finalRows) for (const b of r.bibs) rows.push([r.place, b, participantName(b), "", r.tied ? "SERI" : ""]);
    } else {
      for (const r of recallRows) rows.push(["", r.bib, participantName(r.bib), r.marks, ""]);
    }
    return rows;
  };

  // ---------------- BAGIAN 2 (v4.0.9): BACKUP / DOWNLOAD SEMUA HASIL ----------------
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProg, setBackupProg] = useState({ done: 0, total: 0 });

  const sanitizeFile = (sv: string) => sv.replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

  /** Ambil seluruh data satu kategori (ronde + peserta + suara per ronde) dan
   *  bangun CSV blok-per-ronde + fragmen JSON mentah. Suara diambil dengan
   *  filter GANDA category_id + round_id (konsisten dgn perbaikan kebocoran). */
  const buildCategoryBackup = async (c: WithId<CategoryDoc>) => {
    const db = sb();
    const [r, pa] = await Promise.all([
      db.from("rounds").select("*").eq("category_id", c.id).order("index"),
      db.from("participants").select("*").eq("category_id", c.id).eq("deleted", false).order("ord"),
    ]);
    if (r.error) throw new Error(sbErrorText(r.error));
    if (pa.error) throw new Error(sbErrorText(pa.error));
    const roundsL = ((r.data ?? []) as Record<string, unknown>[]).map(mapRound) as WithId<RoundDoc>[];
    const partsL = ((pa.data ?? []) as Record<string, unknown>[]).map(mapParticipant) as WithId<ParticipantDoc>[];
    const nameOf = (bib: string) => partsL.find((x) => x.bib === bib)?.name ?? bib;
    const activeBibs = partsL.filter((x) => x.status === "active").map((x) => x.bib);
    const now = new Date().toISOString();
    const catDances = c.dances ?? [];
    const votesByRound: Record<string, unknown[]> = {};
    const lines: string[] = [
      "BACKUP HASIL JURI",
      `Event;${(event as WithId<EventDoc>)?.name ?? "-"}`,
      `Kategori;${c.name}`,
      `Diekspor;${now}`,
      "",
    ];
    for (const rd of roundsL) {
      const vo = await db.from("votes").select("*").eq("category_id", c.id).eq("round_id", rd.id);
      if (vo.error) throw new Error(sbErrorText(vo.error));
      const vs = ((vo.data ?? []) as Record<string, unknown>[]).map(mapVote) as WithId<VoteDoc>[];
      votesByRound[String(rd.index)] = vs;
      lines.push(`== RONDE ${rd.index} — ${rd.type} (${rd.status}) ==`);
      lines.push("Peringkat;No. Dada;Nama;Nilai;Keterangan");
      if (rd.type === "Final") {
        const cells = vs.map((v) => ({ judgeId: v.judgeId, dance: v.dance, ranking: v.ranking ?? {} }));
        let rows: { place: number; bibs: string[]; tied: boolean }[] = [];
        if (vs.length > 0 && catDances.length === 1) {
          const ranksByBib: Record<string, number[]> = {};
          for (const b of activeBibs) ranksByBib[b] = [];
          for (const v of cells) for (const b of activeBibs) { const pl = v.ranking?.[b]; if (typeof pl === "number") ranksByBib[b].push(pl); }
          rows = computeRule10(ranksByBib, Object.values(ranksByBib)[0]?.length ?? 0) as typeof rows;
        } else if (vs.length > 0) {
          rows = computeRule11(cells, activeBibs) as typeof rows;
        }
        for (const rr of rows) for (const b of rr.bibs) lines.push(`${rr.place};${b};${nameOf(b)};;${rr.tied ? "SERI" : ""}`);
      } else {
        const cells = vs.map((v) => ({ judgeId: v.judgeId, dance: v.dance, recall: v.recall ?? [] }));
        const rows = vs.length > 0 ? computeRecallResults(cells, activeBibs) : [];
        for (const rr of rows) lines.push(`;${rr.bib};${nameOf(rr.bib)};${rr.marks};tanda recall`);
      }
      lines.push("");
      lines.push(`== KIRIMAN JURI — RONDE ${rd.index} ==`);
      lines.push("Juri;Dance;Status;Recall / Ranking;Waktu");
      for (const v of vs) {
        const detail = v.ranking && Object.keys(v.ranking).length > 0
          ? Object.entries(v.ranking).sort((a, b) => a[1] - b[1]).map(([b, pl]) => `${b}=${pl}`).join(" ")
          : (v.recall ?? []).join(",");
        const upd = (v as unknown as { submittedAt?: string }).submittedAt ?? "";
        lines.push(`${judgeName(v.judgeId)};${v.dance};${v.locked ? "TERKUNCI" : "draft"};${detail};${upd}`);
      }
      lines.push("");
    }
    const csv = "\uFEFF" + lines.join("\n");
    const raw = { category: c, rounds: roundsL, participants: partsL, votes_by_round: votesByRound, exported_at: now };
    return { csv, raw };
  };

  const doBackup = async (mode: "all" | "cat") => {
    if (backupBusy) return;
    const cats = mode === "all" ? categories : (cat ? [cat] : []);
    if (cats.length === 0) { toast("warn", "Pilih kategori dulu untuk backup ini"); return; }
    setBackupBusy(true);
    setBackupProg({ done: 0, total: cats.length });
    try {
      const entries: ZipEntry[] = [];
      const rawCats: unknown[] = [];
      for (let i = 0; i < cats.length; i++) {
        const { csv, raw } = await buildCategoryBackup(cats[i]);
        entries.push({ name: `${String(i + 1).padStart(2, "0")}_${sanitizeFile(cats[i].name)}.csv`, data: strToU8(csv) });
        rawCats.push(raw);
        setBackupProg({ done: i + 1, total: cats.length });
      }
      const rawAll: Record<string, unknown> = {
        event: event,
        judges,
        exported_at: new Date().toISOString(),
        categories: rawCats,
      };
      entries.push({ name: "backup-mentah.json", data: strToU8(JSON.stringify(rawAll, null, 2)) });
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
      const fname = `backup-hasil-juri_${sanitizeFile((event as WithId<EventDoc>)?.name ?? "event")}_${stamp}.zip`;
      const blob = new Blob([buildZip(entries).buffer as ArrayBuffer], { type: "application/zip" });
      downloadBlob(fname, blob);
      toast("success", `Backup selesai: ${cats.length} kategori terkemas di ${fname}`);
    } catch (e) {
      toast("error", `Backup gagal: ${friendlyError(e)}`);
    }
    setBackupBusy(false);
    setBackupProg({ done: 0, total: 0 });
  };

  const doExportCsv = () => {
    downloadText(`hasil_${cat?.name ?? "kategori"}_${round?.type ?? "ronde"}.csv`.replace(/\s+/g, "_"), buildCsv(buildResultRowsForCsv()));
    toast("success", "CSV diunduh");
  };

  const doExportExcel = () => {
    const all = buildResultRowsForCsv();
    downloadExcel(`hasil_${cat?.name ?? "kategori"}_${round?.type ?? "ronde"}`.replace(/\s+/g, "_"), all[0].map((c) => String(c)), all.slice(1));
    toast("success", "Excel (.xls) diunduh");
  };

  // ---------------- laporan cetak A4 (PDF via dialog cetak) ----------------
  const printMeta = (title: string, subtitle?: string, infos?: string[], notes?: string[]) => ({
    eventName: event?.name ?? "-",
    eventDate: event?.date,
    eventLocation: event?.location,
    title,
    subtitle,
    infos,
    notes,
  });

  // BAGIAN 3 (v4.0.9): blok tanda tangan = juri yang MENILAI kategori+ronde ini
  // (fallback: semua juri aktif). Watermark diagonal = teks Pengaturan, fallback nama event.
  const signatureJudges = useMemo(() => {
    const panelIds = panelJudgeFilter(cat, panels);
    const base = panelIds ? judges.filter((j) => panelIds.includes(j.id)) : judges;
    const act = base.filter((j) => j.active).sort((a, b) => a.order - b.order);
    const voted = act.filter((j) => votes.some((v) => v.judgeId === j.id));
    return (voted.length > 0 ? voted : act).map((j) => j.name);
  }, [judges, panels, votes, cat]);

  const doPrintResults = () => {
    if (!round) return;
    const meta: PrintReportMeta = {
      ...printMeta(
        round.type === "Final" ? "HASIL FINAL" : "HASIL RONDE",
        `${cat?.name ?? ""} — Ronde ${round.index} ${round.type}`,
        [`Kategori: ${cat?.name ?? "-"}`, `Dance: ${dances.join(", ")}`, `Status ronde: ${round.status}`],
        round.type === "Final"
          ? ["Final satu dance: Skating System Rule 10; multi-dance: Rule 11 (total tempat + pemutus mayoritas)."]
          : ["Penyisihan s.d. Semi Final: peringkat = jumlah tanda recall dari seluruh juri."]
      ),
      watermarkDiagonal: event?.printWatermark || event?.name,
      signatures: signatureJudges,
      columns: round.type === "Final"
        ? ["Tempat", "No. Dada", "Nama", "Poin", "Ket."]
        : ["Posisi", "No. Dada", "Nama", "Tanda Recall"],
      rows: buildResultRowsForCsv().slice(1).map((r) => [r[0] ?? "", r[1] ?? "", r[2] ?? "", r[3] ?? "", r[4] ?? ""] as (string | number)[]),
    };
    openPrintReport(meta) ? toast("success", "Laporan cetak dibuka") : toast("error", "Popup diblokir browser — izinkan popup lalu coba lagi");
  };

  const doPrintJudgeRecap = () => {
    if (!round) return;
    const activeBibs = catParticipants.filter((p) => p.status === "active").map((p) => p.bib);
    // v4.1.0: rekap hanya juri dari panel kategori terpilih (bila ada panel)
    const panelIds = panelJudgeFilter(cat, panels);
    const activeJudges = judges
      .filter((j) => j.active && (!panelIds || panelIds.includes(j.id)))
      .sort((a, b) => a.order - b.order);
    const meta: PrintReportMeta = {
      ...printMeta(
        "REKAP PENILAIAN JURI",
        `${cat?.name ?? ""} — Ronde ${round.index} ${round.type}`,
        [`Juri aktif: ${activeJudges.length}`, `Dance: ${dances.join(", ")}`],
        votes.length === 0 ? ["Belum ada kiriman juri pada ronde ini."] : ["Isi sel = dance yang dipilih (recall) juri untuk peserta tersebut."]
      ),
      watermarkDiagonal: event?.printWatermark || event?.name,
      signatures: signatureJudges,
      columns: ["No. Dada", "Nama", ...activeJudges.map((j) => j.name), "Total Tanda"],
      rows: activeBibs.map((b) => [
        b,
        participantName(b),
        ...activeJudges.map((j) => dances.filter((d) => votes.some((v) => v.judgeId === j.id && v.dance === d && (v.recall ?? []).includes(b))).join(",") || "-"),
        activeJudges.reduce((acc, j) => acc + dances.filter((d) => votes.some((v) => v.judgeId === j.id && v.dance === d && (v.recall ?? []).includes(b))).length, 0),
      ]),
    };
    openPrintReport(meta) ? toast("success", "Rekap juri dibuka untuk cetak") : toast("error", "Popup diblokir browser — izinkan popup lalu coba lagi");
  };

  const doPrintParticipants = () => {
    const meta: PrintReportMeta = {
      ...printMeta("DAFTAR PESERTA", cat?.name ?? "", [`Kategori: ${cat?.name ?? "-"}`, `Jumlah: ${catParticipants.length} peserta`]),
      watermarkDiagonal: event?.printWatermark || event?.name,
      columns: ["No. Urut", "No. Dada", "Nama", "Status"],
      rows: [...catParticipants]
        .sort(compareParticipants)
        .map((p, i) => [i + 1, p.bib, p.name, p.status === "eliminated" ? `Gugur` : "Aktif"]),
    };
    openPrintReport(meta) ? toast("success", "Daftar peserta dibuka untuk cetak") : toast("error", "Popup diblokir browser — izinkan popup lalu coba lagi");
  };

  const doPublish = async () => {
    if (!cat || !round) return;
    const rows =
      round.type === "Final"
        ? finalRows.flatMap((r) =>
            r.bibs.map((b) => ({
              place: r.place as number | null,
              bib: b,
              name: participantName(b),
              value: 0,
              points: pointsForPlace(r.place, event?.pointsTable),
              tied: r.tied,
            }))
          )
        : recallRows.map((r, i) => ({
            place: (i + 1) as number | null,
            bib: r.bib,
            name: participantName(r.bib),
            value: r.marks,
            points: 0,
            tied: false,
          }));
    try {
      await publishResults(actor, eventId, {
        eventName: (event as WithId<EventDoc>)?.name ?? "",
        categoryId: cat.id,
        categoryName: cat.name,
        groupKey: cat.groupKey,
        roundId: round.id,
        roundType: round.type,
        rows,
      });
      toast("success", "Dipublikasikan ke layar publik");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  const liveLink = typeof window !== "undefined" ? `${window.location.origin}/live/${eventId}` : "";

  return (
    <div className="space-y-4">
      {/* Selector */}
      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <select value={selCat} onChange={(e) => { setSelCat(e.target.value); setSelRound(""); }} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none">
          {categories.map((c) => (
            <option key={c.id} value={c.id}>#{c.order} {c.name}</option>
          ))}
        </select>
        <select value={selRound} onChange={(e) => setSelRound(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold outline-none">
          <option value="">(pilih ronde)</option>
          {catRounds.map((r) => (
            <option key={r.id} value={r.id}>Ronde {r.index} — {r.type} ({r.status})</option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap gap-2 no-print">
          <button onClick={doExportCsv} disabled={!round} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50 disabled:opacity-40">Export CSV</button>
          <button onClick={doExportExcel} disabled={!round} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50 disabled:opacity-40">Export Excel</button>
          <button onClick={doPrintResults} disabled={!round} className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-extrabold text-white hover:bg-slate-700 disabled:opacity-40">Cetak Hasil (A4/PDF)</button>
          <button onClick={doPrintJudgeRecap} disabled={!round} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50 disabled:opacity-40">Cetak Rekap Juri</button>
          <button onClick={doPrintParticipants} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50">Cetak Daftar Peserta</button>
          <button onClick={doPublish} disabled={!round} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-40">Publikasi</button>
          <button onClick={() => void doBackup("all")} disabled={backupBusy} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-40">
            {backupBusy && backupProg.total > 0 ? `Mengemas ${backupProg.done}/${backupProg.total}…` : "Download Semua Hasil (ZIP)"}
          </button>
          <button onClick={() => void doBackup("cat")} disabled={backupBusy} className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
            Backup Kategori Ini (ZIP)
          </button>
          <button
            onClick={() => copyToClipboard(liveLink).then((ok) => toast(ok ? "success" : "warn", ok ? "Tautan layar publik disalin" : "Tidak bisa menyalin otomatis"))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50"
          >
            Salin Tautan /live
          </button>
        </div>
      </section>

      {backupBusy && backupProg.total > 0 && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 no-print">
          <div className="flex items-center justify-between text-xs font-extrabold text-emerald-800">
            <span>Mengemas backup… {backupProg.done}/{backupProg.total} kategori</span>
            <span>{Math.round((backupProg.done / backupProg.total) * 100)}%</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white">
            <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${Math.round((backupProg.done / backupProg.total) * 100)}%` }} />
          </div>
        </div>
      )}

      {/* Tabel hasil */}
      {catLoading && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm font-bold text-slate-500 shadow-card">
          Memuat ronde &amp; peserta kategori terpilih…
        </section>
      )}
      {!catLoading && round && votesLoading && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3 text-center text-xs font-bold text-slate-500 shadow-card">
          Memuat nilai ronde ini…
        </section>
      )}
      {!catLoading && round && (
        <section className="print-block overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <h2 className="text-base font-extrabold text-slate-900">
            Hasil — {cat?.name} · Ronde {round.index} {round.type}
          </h2>
          {round.type === "Final" ? (
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase text-slate-500">
                  <th className="px-3 py-2">Tempat</th>
                  <th className="px-3 py-2">No. Dada</th>
                  <th className="px-3 py-2">Nama</th>
                  <th className="px-3 py-2">Poin</th>
                </tr>
              </thead>
              <tbody>
                {finalRows.map((r) =>
                  r.bibs.map((b, i) => (
                    <tr key={b} className={r.tied ? "bg-amber-50" : "bg-emerald-50/50"}>
                      <td className="px-3 py-2 font-extrabold">{r.tied ? `${r.place} (seri)` : i === 0 ? r.place : ""}</td>
                      <td className="px-3 py-2 font-mono font-extrabold text-brand-700">{b}</td>
                      <td className="px-3 py-2 font-semibold">{participantName(b)}</td>
                      <td className="px-3 py-2">{pointsForPlace(r.place, event?.pointsTable)}</td>
                    </tr>
                  ))
                )}
                {finalRows.length === 0 && (
                  <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">Belum ada nilai lengkap.</td></tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b-2 border-slate-200 bg-slate-50 text-left text-xs font-extrabold uppercase text-slate-500">
                  <th className="px-3 py-2">Posisi</th>
                  <th className="px-3 py-2">No. Dada</th>
                  <th className="px-3 py-2">Nama</th>
                  <th className="px-3 py-2">Tanda Recall</th>
                </tr>
              </thead>
              <tbody>
                {recallRows.map((r, i) => (
                  <tr key={r.bib} className={r.marks >= (recallRows[round.quota - 1]?.marks ?? 0) ? "bg-emerald-50" : ""}>
                    <td className="px-3 py-2 font-extrabold">{i + 1}</td>
                    <td className="px-3 py-2 font-mono font-extrabold text-brand-700">{r.bib}</td>
                    <td className="px-3 py-2 font-semibold">{participantName(r.bib)}</td>
                    <td className="px-3 py-2 font-extrabold">{r.marks}</td>
                  </tr>
                ))}
                {recallRows.length === 0 && (
                  <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">Belum ada suara.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </section>
      )}

      {/* Kiriman juri */}
      {round && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <h2 className="text-base font-extrabold text-slate-900">Kiriman Juri</h2>
          <div className="mt-2 space-y-2">
            {votes.map((v) => (
              <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5">
                <div className="text-sm">
                  <b>{judgeName(v.judgeId)}</b> · dansa <b>{v.dance}</b> ·{" "}
                  {v.locked ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-extrabold text-emerald-700">TERKUNCI</span>
                  ) : (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-extrabold text-amber-700">TERBUKA</span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => doUnlock(v)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Buka Kunci</button>
                  <button onClick={() => doEditVote(v)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">Edit Skor</button>
                  <button onClick={() => doResetJudge(v.judgeId)} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100">Reset Juri</button>
                </div>
              </div>
            ))}
            {votes.length === 0 && <p className="py-4 text-center text-sm text-slate-500">Belum ada kiriman.</p>}
          </div>
        </section>
      )}

      <PublishedList actor={actor} />
      <MergedResults actor={actor} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Daftar publikasi aktif + batalkan publikasi (V2 bagian M)
// ---------------------------------------------------------------------------

function PublishedList({ actor }: { actor: string }) {
  const { eventId, bump } = useEventData();
  const toast = useToast();
  const modal = useModal();
  const [pubs, setPubs] = useState<WithId<PublishedDoc>[]>([]);
  useEffect(() => {
    if (!eventId || !isClient) return;
    const db = sb();
    let alive = true;
    const fetchPubs = async () => {
      const { data, error } = await db.from("published").select("*").eq("event_id", eventId);
      if (!alive) return;
      if (error) { console.warn(sbErrorText(error)); return; }
      setPubs(((data ?? []) as Record<string, unknown>[]).map(mapPublished));
    };
    void fetchPubs();
    return () => { alive = false; };
  }, [eventId, bump.published ?? 0]);

  const doUnpublish = async (p: WithId<PublishedDoc>) => {
    const ok = await modal.confirm({
      title: "Batalkan publikasi?",
      message: `"${p.categoryName} — ${p.roundType}" akan dihapus dari layar publik. Data hasil di tab ini tetap ada.`,
      danger: true,
      confirmLabel: "Batalkan Publikasi",
    });
    if (!ok) return;
    try {
      await unpublishResults(actor, eventId, p.id, `${p.categoryName} — ${p.roundType}`);
      toast("success", "Publikasi dibatalkan");
    } catch (e) {
      toast("error", friendlyError(e));
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
      <h2 className="text-base font-extrabold text-slate-900">Status Publikasi ({pubs.length})</h2>
      <p className="mt-1 text-xs text-slate-500">Hasil yang tampil di layar publik /live. Publikasi baru menimpa hasil kategori+ronde yang sama.</p>
      <div className="mt-2 space-y-2">
        {pubs.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-2.5">
            <div className="text-sm font-semibold text-slate-700">
              <b>{p.categoryName}</b> · {p.roundType} · {p.rows.length} baris
            </div>
            <button onClick={() => doUnpublish(p)} className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">
              Batalkan Publikasi
            </button>
          </div>
        ))}
        {pubs.length === 0 && <p className="py-3 text-center text-sm text-slate-500">Belum ada yang dipublikasikan.</p>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Hasil gabungan kategori kembar nama (dari data yang dipublikasikan)
// ---------------------------------------------------------------------------

function MergedResults({ actor }: { actor: string }) {
  const { eventId, event, bump } = useEventData();
  const toast = useToast();
  const [published, setPublished] = useState<WithId<PublishedDoc>[]>([]);
  useEffect(() => {
    if (!eventId || !isClient) return;
    const db = sb();
    let alive = true;
    const fetchPubs = async () => {
      const { data, error } = await db.from("published").select("*").eq("event_id", eventId);
      if (!alive) return;
      if (error) { console.warn(sbErrorText(error)); return; }
      setPublished(((data ?? []) as Record<string, unknown>[]).map(mapPublished));
    };
    void fetchPubs();
    return () => { alive = false; };
  }, [eventId, bump.published ?? 0]);

  const groups = useMemo(() => {
    const byKey = new Map<string, WithId<PublishedDoc>[]>();
    for (const p of published) {
      const key = p.groupKey ?? p.categoryName;
      byKey.set(key, [...(byKey.get(key) ?? []), p]);
    }
    return [...byKey.entries()].filter(([, docs]) => docs.length > 1);
  }, [published]);

  const mergedRows = (docs: WithId<PublishedDoc>[]) => {
    const points: Record<string, { name: string; points: number; places: (number | null)[] }> = {};
    for (const d of docs) {
      for (const row of d.rows) {
        const cur = points[row.bib] ?? { name: row.name, points: 0, places: [] };
        cur.points += row.points ?? 0;
        cur.places.push(row.place);
        points[row.bib] = cur;
      }
    }
    return Object.entries(points)
      .map(([bib, v]) => ({ bib, ...v }))
      .sort((a, b) => b.points - a.points || compareBibs(a.bib, b.bib));
  };

  return (
    <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-card">
      <h2 className="text-base font-extrabold text-slate-900">Hasil Gabungan (Kategori Kembar Nama)</h2>
      <p className="mt-1 text-xs text-slate-500">
        Poin final dijumlahkan per nomor dada lintas kategori dengan nama sama. Export dan layar publik memakai versi gabungan ini.
      </p>
      <div className="mt-3 space-y-4">
        {groups.map(([key, docs]) => {
          const rows = mergedRows(docs);
          return (
            <div key={key} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
              <div className="text-sm font-extrabold text-slate-800">{docs[0].categoryName} <span className="text-xs font-bold text-emerald-700">({docs.length} kategori digabung)</span></div>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-extrabold uppercase text-slate-500">
                    <th className="py-1.5">No. Dada</th>
                    <th className="py-1.5">Nama</th>
                    <th className="py-1.5">Poin Gabungan</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.bib} className="border-b border-slate-100">
                      <td className="py-1.5 font-mono font-extrabold text-brand-700">{r.bib}</td>
                      <td className="py-1.5 font-semibold">{r.name}</td>
                      <td className="py-1.5 font-extrabold">{r.points} <span className="text-xs font-normal text-slate-400">(posisi {i + 1})</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
        {groups.length === 0 && (
          <p className="py-3 text-center text-sm text-slate-500">Belum ada kategori kembar nama yang dipublikasikan.</p>
        )}
      </div>
      <div className="mt-3 flex gap-2 no-print">
        <button
          onClick={() => {
            const header = ["No. Dada", "Nama", "Poin Gabungan"];
            const all: (string | number)[][] = [header];
            for (const [, docs] of groups) {
              for (const r of mergedRows(docs)) all.push([r.bib, r.name, r.points]);
            }
            downloadText("hasil_gabungan.csv", buildCsv(all));
            toast("success", "CSV gabungan diunduh");
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50"
        >
          Export CSV Gabungan
        </button>
      </div>
    </section>
  );
}
