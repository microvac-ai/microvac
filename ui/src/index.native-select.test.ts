import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "index.css"), "utf8");

function readRuleBody(source: string, selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : null;
}

describe("index.css native select option list in dark theme", () => {
  it("paints dark-theme options on the popover surface so transparent selects stay readable", () => {
    const body = readRuleBody(css, ".dark select option,\n.dark select optgroup");
    expect(body).not.toBeNull();
    expect(body).toMatch(/background-color:\s*var\(--popover\);/);
    expect(body).toMatch(/color:\s*var\(--popover-foreground\);/);
  });
});
