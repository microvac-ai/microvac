import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "index.css"), "utf8");

function readRuleBody(source: string, selector: string): string | null {
  // Plain string scanning instead of a dynamically built RegExp: semgrep's
  // detect-non-literal-regexp rule flags `new RegExp(variable)` as a ReDoS
  // risk even though this selector is a fixed test literal, not user input.
  const selectorStart = source.indexOf(selector);
  if (selectorStart === -1) return null;
  const braceOpen = source.indexOf("{", selectorStart + selector.length);
  if (braceOpen === -1) return null;
  const braceClose = source.indexOf("}", braceOpen + 1);
  if (braceClose === -1) return null;
  return source.slice(braceOpen + 1, braceClose);
}

describe("index.css native select option list in dark theme", () => {
  it("paints dark-theme options on the popover surface so transparent selects stay readable", () => {
    const body = readRuleBody(css, ".dark select option,\n.dark select optgroup");
    expect(body).not.toBeNull();
    expect(body).toMatch(/background-color:\s*var\(--popover\);/);
    expect(body).toMatch(/color:\s*var\(--popover-foreground\);/);
  });
});
