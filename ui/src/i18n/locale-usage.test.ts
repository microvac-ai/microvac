import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { localeMessages, DEFAULT_LOCALE } from "./locales";
import { validateLocaleMessages } from "./locale-validation";
import { upstreamMessages } from "../microvac/i18n/upstream";

const SRC_DIR = path.resolve(import.meta.dirname, "..");
const SCANNABLE_EXTENSIONS = new Set([".ts", ".tsx"]);
const TEST_FILE = /\.test\.tsx?$/;
const SKIPPED_DIR_NAMES = new Set(["node_modules", "i18n"]);
// Matches `t("a.b.c")`, `t('a.b.c', opts)`, `i18n.t(\`a.b.c\`)`, and the
// upstream pages' `T("a.b.c")` (ADR 0020). Dynamic keys
// (built from a variable or template interpolation) are invisible to this
// scan on purpose: flag only the literal keys we can prove either way.
const TRANSLATION_CALL = /\b[tT]\(\s*["'`]([a-zA-Z0-9_.-]+)["'`]/g;

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIR_NAMES.has(entry.name)) continue;
      collectSourceFiles(fullPath, out);
      continue;
    }
    // Tests call `t` with their own fixture keys, not the UI's.
    if (TEST_FILE.test(entry.name)) continue;
    if (SCANNABLE_EXTENSIONS.has(path.extname(entry.name))) out.push(fullPath);
  }
  return out;
}

function collectUsedKeys(): Set<string> {
  const used = new Set<string>();
  for (const file of collectSourceFiles(SRC_DIR)) {
    const content = fs.readFileSync(file, "utf8");
    for (const match of content.matchAll(TRANSLATION_CALL)) {
      used.add(match[1]);
    }
  }
  return used;
}

// i18next plural forms: `key_one` / `key_other` answer a `t("key", { count })` call.
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function baseKey(key: string): string {
  return key.replace(PLURAL_SUFFIX, "");
}

function flattenLeafKeys(node: unknown, prefix: string[] = []): string[] {
  if (typeof node !== "object" || node === null) return [prefix.join(".")];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    flattenLeafKeys(value, [...prefix, key]),
  );
}

describe("translation key usage", () => {
  const usedKeys = collectUsedKeys();
  const definedKeys = new Set([
    ...flattenLeafKeys(localeMessages[DEFAULT_LOCALE]),
    ...flattenLeafKeys(upstreamMessages.en),
  ].filter(Boolean));

  it("has no literal t(...) key in the UI that is missing from the reference locale", () => {
    const definedBases = new Set([...definedKeys].map(baseKey));
    const missing = [...usedKeys].filter((key) => !definedKeys.has(key) && !definedBases.has(key)).sort();
    expect(missing).toEqual([]);
  });

  it("has no reference-locale key that no UI code references", () => {
    const unused = [...definedKeys].filter((key) => !usedKeys.has(key) && !usedKeys.has(baseKey(key))).sort();
    expect(unused).toEqual([]);
  });
});

describe("upstream page text", () => {
  it("has the same keys and placeholders in French as in English", () => {
    expect(validateLocaleMessages(upstreamMessages.fr, upstreamMessages.en)).toEqual([]);
  });

  it("does not redefine a key of the shared locale files", () => {
    const shared = new Set(flattenLeafKeys(localeMessages[DEFAULT_LOCALE]));
    expect(flattenLeafKeys(upstreamMessages.en).filter((key) => key && shared.has(key))).toEqual([]);
  });
});
