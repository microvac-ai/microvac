import { describe, expect, it } from "vitest";
import { upstreamMessages } from "./index";

// MON-1242: "Compétences" was renamed to "Skills" everywhere in the French
// UI (menu, titles, buttons, messages). This guards against regressions
// reintroducing the old label in the upstream fr.json translation bundle.
describe("fr.json skills label", () => {
  it("never reintroduces the retired 'Compétences' label", () => {
    const serialized = JSON.stringify(upstreamMessages.fr);
    expect(serialized.includes("Compétences")).toBe(false);
  });
});
