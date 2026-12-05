import { describe, expect, it } from "vitest";
import { messages } from "../src/messages.js";

type Messages = { [key: string]: string | Messages };

function leaves(bundle: Messages, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(bundle)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [inner, text] of leaves(value, path)) out.set(inner, text);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g)].map((match) => match[1]).sort();

describe("plugin messages", () => {
  it("French has every English key, with the same placeholders", () => {
    const en = leaves(messages.en);
    const fr = leaves(messages.fr);
    expect([...fr.keys()].sort()).toEqual([...en.keys()].sort());
    for (const [key, text] of en) expect(placeholders(fr.get(key)!), key).toEqual(placeholders(text));
  });
});
