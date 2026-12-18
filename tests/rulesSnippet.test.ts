/**
 * Menjaga agar teks rules di src/lib/rulesSnippet.ts IDENTIK dengan file
 * firestore.rules di root. Kalau file rules diubah, jalankan ulang pembangkit
 * snippet (atau salin manual) supaya tombol "Salin Rules" di panel perbaikan
 * login operator selalu mengirim rules yang benar.
 */
import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { RULES_SNIPPET } from "../src/lib/rulesSnippet";

describe("rulesSnippet", () => {
  it("identik dengan firestore.rules (tombol Salin Rules tidak boleh basi)", () => {
    const file = fs.readFileSync("firestore.rules", "utf8").trim();
    expect(RULES_SNIPPET.trim()).toBe(file);
  });

  it("memuat aturan bootstrap klaim operator pertama", () => {
    expect(RULES_SNIPPET).toContain("request.auth.token.email != null");
    expect(RULES_SNIPPET).toContain("allow update, delete: if isAdmin();");
  });
});
