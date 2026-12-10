import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { companies } from "./schema/companies.js";

function column(table: Parameters<typeof getTableConfig>[0], columnName: string) {
  const match = getTableConfig(table).columns.find((candidate) => candidate.name === columnName);
  if (!match) throw new Error(`Column ${columnName} not found`);
  return match;
}

describe("companies.decision_type_color_prefs default", () => {
  // MON-1336: defaultDecisionTypeColorPrefs() in packages/shared flipped to
  // enabled: true, but the DB column default (read by any insert that omits
  // the field, i.e. every new company) was left at enabled: false — a new
  // company would silently get the undifferentiated rail colour even though
  // the code-level default and the Zod schema both say "on". Keep this
  // column's default in lock-step with packages/shared/src/decision-type-colors.ts.
  it("defaults new companies to the recommended colours enabled", () => {
    expect(column(companies, "decision_type_color_prefs").default).toEqual({
      enabled: true,
      // MON-1410 round 5/6: grill_question's recommended hue moved to cyan.
      colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
    });
  });
});
