import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXAMPLES, SKILL_PATH, renderSkill } from "../scripts/generate-skill.mjs";
import { COMPONENT_NAMES } from "../src/library.js";
import { checkCard } from "../src/validate.js";

describe("openui-cards skill", () => {
  it("is generated from the card library (run `pnpm --filter @microvac/plugin-openui-cards build:skill`)", () => {
    expect(readFileSync(SKILL_PATH, "utf8")).toBe(renderSkill());
  });

  it("lists every component of the library", () => {
    const skill = renderSkill();
    for (const name of COMPONENT_NAMES) expect(skill).toContain(`${name}(`);
    expect(skill).not.toMatch(/\bQuery\(\s*"/);
  });

  it("gives examples the server accepts", () => {
    expect(checkCard(EXAMPLES.decision)).toMatchObject({ ok: true, buttons: [{ id: "apply" }, { id: "later" }] });
    expect(checkCard(EXAMPLES.presentation)).toMatchObject({ ok: true, buttons: [] });
  });
});
