import { describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { upstreamMessages } from "./index";

function firstLeaf(node: unknown, path: string[] = []): [string, string] | null {
  if (typeof node === "string") return [path.join("."), node];
  if (typeof node !== "object" || node === null) return null;
  for (const [key, value] of Object.entries(node)) {
    const leaf = firstLeaf(value, [...path, key]);
    if (leaf) return leaf;
  }
  return null;
}

describe("upstream page text", () => {
  const leaf = firstLeaf(upstreamMessages.en);

  it("resolves through the default t lookup in English and French", () => {
    expect(leaf).not.toBeNull();
    const [key, english] = leaf!;
    expect(i18n.getFixedT("en")(key)).toBe(english);
    expect(i18n.getFixedT("fr")(key)).toBe(key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], upstreamMessages.fr));
  });

  it("falls back to English for a language without upstream text", () => {
    const [key, english] = leaf!;
    expect(i18n.getFixedT("de")(key)).toBe(english);
  });
});
