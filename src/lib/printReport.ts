"use client";

/**
 * Laporan cetak A4 + ekspor (spesifikasi V2 bagian M).
 * - openPrintReport: membuka jendela laporan rapi (A4) lalu memanggil print()
 *   -> hasil bisa disimpan sebagai PDF dari dialog cetak browser.
 * - downloadExcel: ekspor .xls (HTML table) yang terbuka langsung di Excel/WPS.
 * Identitas event, tanggal cetak, dan watermark penyelenggara disertakan di setiap laporan.
 */

export interface PrintReportMeta {
  eventName: string;
  eventDate?: string;
  eventLocation?: string;
  watermark?: string;
  /** Judul dokumen, mis. "Hasil Final — Kategori X" */
  title: string;
  /** Subjudul, mis. nama kategori / ronde */
  subtitle?: string;
  /** Baris info tambahan di bawah judul */
  infos?: string[];
  /** Kolom header tabel */
  columns: string[];
  /** Baris data (sel sudah berupa teks) */
  rows: (string | number)[][];
  /** Catatan kaki (mis. keterangan seri, aturan yang dipakai) */
  notes?: string[];
}

const WATERMARK_DEFAULT = "I Gede Yudi Septian Permana, S.Or., M.Pd";

function esc(s: string | number | undefined | null): string {
  const v = s == null ? "" : String(s);
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildReportHtml(meta: PrintReportMeta): string {
  const now = new Date();
  const printedAt = now.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });
  const head = [
    meta.eventDate ? `Tanggal: ${esc(meta.eventDate)}` : "",
    meta.eventLocation ? `Lokasi: ${esc(meta.eventLocation)}` : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>${esc(meta.title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm 16mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #111827; margin: 0; font-size: 12px; }
  .doc-header { border-bottom: 2.5px solid #111827; padding-bottom: 8px; margin-bottom: 12px; }
  .doc-header h1 { font-size: 17px; margin: 0; letter-spacing: .2px; }
  .doc-header .sub { font-size: 12.5px; font-weight: 700; margin-top: 3px; }
  .doc-header .meta { font-size: 10.5px; color: #374151; margin-top: 3px; }
  .doc-title { margin: 0 0 10px; font-size: 14px; font-weight: 800; border-left: 5px solid #1d4ed8; padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #9ca3af; padding: 5px 7px; text-align: left; vertical-align: top; }
  th { background: #eef2f7; font-size: 10.5px; text-transform: uppercase; letter-spacing: .4px; }
  tr:nth-child(even) td { background: #f8fafc; }
  .num { text-align: center; font-weight: 700; }
  .notes { margin-top: 10px; font-size: 10.5px; color: #374151; }
  .doc-footer { margin-top: 18px; border-top: 1px solid #9ca3af; padding-top: 6px; font-size: 10px; color: #4b5563; display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .watermark-line { font-weight: 700; color: #111827; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <div class="doc-header">
    <h1>Dancesport E-Judging &amp; Scrutineering</h1>
    <div class="sub">${esc(meta.eventName)}</div>
    ${head ? `<div class="meta">${head}</div>` : ""}
    <div class="meta">Cloud Firestore Real-Time — danceeco-650ec</div>
  </div>
  <div class="doc-title">${esc(meta.title)}${meta.subtitle ? ` — ${esc(meta.subtitle)}` : ""}</div>
  ${meta.infos && meta.infos.length ? `<div class="meta" style="margin-bottom:4px">${meta.infos.map((i) => esc(i)).join(" &nbsp;·&nbsp; ")}</div>` : ""}
  <table>
    <thead><tr>${meta.columns.map((c, i) => `<th${i === 0 ? ' style="width:34px"' : ""}>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>
      ${meta.rows
        .map(
          (r) =>
            `<tr>${r
              .map((cell, i) => `<td${i !== 1 && i !== 2 && /^[0-9.,%\-]+$/.test(String(cell)) ? ' class="num"' : ""}>${esc(cell)}</td>`)
              .join("")}</tr>`
        )
        .join("\n      ")}
    </tbody>
  </table>
  ${meta.notes && meta.notes.length ? `<div class="notes">${meta.notes.map((n) => `• ${esc(n)}`).join("<br>")}</div>` : ""}
  <div class="doc-footer">
    <span class="watermark-line">${esc(meta.watermark || WATERMARK_DEFAULT)}</span>
    <span>Dicetak: ${esc(printedAt)}</span>
  </div>
  <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body>
</html>`;
}

/** Buka laporan cetak di jendela baru (fallback: tab same-origin). Popup diblokir -> toast di UI. */
export function openPrintReport(meta: PrintReportMeta): boolean {
  const html = buildReportHtml(meta);
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

/** Ekspor tabel ke .xls (HTML table, mime Excel) — tanpa dependensi tambahan, terbuka di Excel/WPS/LibreOffice. */
export function downloadExcel(filename: string, columns: string[], rows: (string | number)[][]): void {
  const escCell = (v: string | number) => esc(v);
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">
<style>td,th{border:1px solid #999;padding:4px 6px;} th{background:#eef2f7;font-weight:bold;}</style></head>
<body><table><thead><tr>${columns.map((c) => `<th>${escCell(c)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((cell) => `<td>${escCell(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></body></html>`;
  const blob = new Blob(["\uFEFF" + html], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".xls") ? filename : `${filename}.xls`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
