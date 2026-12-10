import { describe, expect, it } from "vitest";
import { pauseProjectSchema, projectPausePrefsSchema, snoozeProjectSchema } from "./project-pause.js";

describe("project pause contracts (ADR 0030)", () => {
  it("fill the company settings with their defaults", () => {
    expect(projectPausePrefsSchema.parse({})).toEqual({ resumeBehaviour: "resume_notify", reactivateOnTaskDefault: false });
    expect(projectPausePrefsSchema.parse({ resumeBehaviour: "ask" }).resumeBehaviour).toBe("ask");
    expect(projectPausePrefsSchema.safeParse({ resumeBehaviour: "later" }).success).toBe(false);
    expect(projectPausePrefsSchema.safeParse({ extra: true }).success).toBe(false);
  });

  it("leave runs in progress running unless asked", () => {
    expect(pauseProjectSchema.parse({})).toEqual({ stopActiveRuns: false });
    expect(snoozeProjectSchema.parse({ resumeAt: "2027-06-01T00:00:00.000Z" })).toMatchObject({
      resumeAt: new Date("2027-06-01T00:00:00.000Z"), stopActiveRuns: false,
    });
    expect(snoozeProjectSchema.safeParse({}).success).toBe(false);
    expect(snoozeProjectSchema.safeParse({ resumeAt: "not a date" }).success).toBe(false);
  });
});
