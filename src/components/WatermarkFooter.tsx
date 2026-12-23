/**
 * v4.1.3: Footer kredit/watermark — sama seperti aplikasi lama, kini dipakai
 * operator (AppShell) DAN halaman juri (login + tablet) di bagian bawah.
 * tone="dark" untuk latar terang, tone="light" untuk latar gelap, compact
 * untuk strip tipis di dock tablet juri.
 */
export function WatermarkFooter({
  compact = false,
  tone = "dark",
  className = "",
}: {
  compact?: boolean;
  tone?: "dark" | "light";
  className?: string;
}) {
  const size = compact ? "text-[10px]" : "text-[0.78rem]";
  const base = `text-center ${tone === "light" ? "text-white/60" : "text-slate-500"}`;
  const name = tone === "light" ? "font-extrabold text-white" : "font-extrabold text-slate-600";
  return (
    <div className={`${size} ${base} ${className}`}>
      <span className={name}>I Gede Yudi Septian Permana, S.Or., M.Pd</span>
      <span className="mx-1.5 opacity-50">&bull;</span>
      <span>Supabase Real-Time</span>
    </div>
  );
}
