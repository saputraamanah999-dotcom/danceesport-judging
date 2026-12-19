"use client";

/**
 * Layar publik /live/[eventId]: hanya baca, menampilkan hasil yang sudah
 * dipublikasikan operator. Tanpa login; aturan anti-salin juga berlaku di sini.
 */
import { useMemo } from "react";
import { collection } from "firebase/firestore";
import { useParams } from "next/navigation";
import Link from "next/link";
import { getDb, isClient } from "@/lib/firebase";
import { useLiveQuery } from "@/lib/useLiveQuery";
import { SyncChip } from "@/components/SyncChip";
import { compareBibs } from "@/lib/normalize";
import type { PublishedDoc, PublishedRow } from "@/lib/types";

export default function LivePage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params?.eventId ?? "";

  const pubQ = useMemo(() => (eventId && isClient ? collection(getDb(), "events", eventId, "published") : null), [eventId]);
  const pubLQ = useLiveQuery<PublishedDoc>(pubQ);
  const pubs = [...pubLQ.data].sort(
    (a, b) => (a.categoryName ?? "").localeCompare(b.categoryName ?? "") || (a.roundType ?? "").localeCompare(b.roundType ?? "")
  );

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-xs font-bold text-slate-400 hover:text-white">
            ← Beranda
          </Link>
          <div className="text-sm font-extrabold">Layar Hasil Publik</div>
          <div style={{ filter: "none" }}>
            <SyncChip />
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        {pubLQ.loading && <p className="py-16 text-center text-slate-500">Memuat hasil...</p>}

        {!pubLQ.loading && pubs.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900 p-10 text-center">
            <p className="text-lg font-extrabold text-slate-300">Belum ada hasil yang dipublikasikan</p>
            <p className="mt-1 text-sm text-slate-500">Operator akan mempublikasikan hasil di sini setelah ronde selesai.</p>
          </div>
        )}

        {pubs.map((p) => (
          <section key={p.id} className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-lg">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 bg-gradient-to-r from-brand-800 to-cyan-800 px-5 py-4">
              <h2 className="text-lg font-extrabold">{p.categoryName}</h2>
              <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold">{p.roundType}</span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 text-left text-xs font-extrabold uppercase text-slate-400">
                  <th className="px-5 py-2.5">Posisi</th>
                  <th className="px-5 py-2.5">No. Dada</th>
                  <th className="px-5 py-2.5">Nama</th>
                  {p.roundType === "Final" ? <th className="px-5 py-2.5">Poin</th> : <th className="px-5 py-2.5">Recall</th>}
                </tr>
              </thead>
              <tbody>
                {p.rows
                  .slice()
                  .sort((a: PublishedRow, b: PublishedRow) => (a.place ?? 999) - (b.place ?? 999) || compareBibs(a.bib, b.bib))
                  .map((row) => (
                    <tr key={row.bib} className={row.place === 1 ? "bg-amber-500/10" : ""}>
                      <td className="px-5 py-2.5 font-extrabold">
                        {row.tied ? "SERI" : row.place ?? "-"}
                      </td>
                      <td className="px-5 py-2.5 font-mono font-extrabold text-cyan-300">{row.bib}</td>
                      <td className="px-5 py-2.5 font-semibold">{row.name}</td>
                      <td className="px-5 py-2.5 font-bold">{p.roundType === "Final" ? row.points ?? 0 : row.value}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))}

        <p className="pb-8 text-center text-xs text-slate-600">
          Realtime · hasil resmi setelah dipublikasikan operator · teks tidak dapat disalin
        </p>
      </div>
    </main>
  );
}
