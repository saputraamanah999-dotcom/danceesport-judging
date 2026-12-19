/**
 * Dibangkitkan otomatis: regenerasi src/lib/rulesSnippet.ts dari firestore.rules.
 * Menjaga tombol "Salin Rules" identik dengan file rules di root.
 * Pakai: node scripts/gen-rules-snippet.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const rules = readFileSync("firestore.rules", "utf8");
const escaped = rules.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

const out = `/**
 * Salinan firestore.rules untuk tombol "Salin Rules" pada panel perbaikan login.
 * WAJIB identik dengan file firestore.rules di root (dijaga oleh tests/rulesSnippet.test.ts).
 * Dipakai agar operator bisa menerapkan rules langsung dari HP lewat Firebase Console,
 * tanpa npm install dan tanpa komputer.
 * DIBANGKITKAN OTOMATIS dari firestore.rules v3 (scripts/gen-rules-snippet.mjs) — jangan edit manual.
 */
export const RULES_SNIPPET = "${escaped}";
`;

writeFileSync("src/lib/rulesSnippet.ts", out);
console.log("rulesSnippet.ts regenerated:", rules.length, "chars");
