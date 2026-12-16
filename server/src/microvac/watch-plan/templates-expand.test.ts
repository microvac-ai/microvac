// Watch plan templates (ADR 0037 "Templates", MON-1769): pure unit tests for
// expanding a template's checks (which omit `prUrl`) into an arm-ready ad-hoc
// check list, and for the request schemas the templates routes validate
// against. No database: `server/src/microvac/watch-plan/templates.db.test.ts`
// covers the CRUD persistence.
import { describe, expect, it } from "vitest";
import {
  createWatchPlanTemplateRequestSchema,
  expandWatchPlanTemplateChecks,
  updateWatchPlanTemplateRequestSchema,
  watchPlanTemplateCheckSpecSchema,
} from "@paperclipai/shared";

const PR_URL = "https://github.com/microvac-ai/microvac/pull/355";

describe("expandWatchPlanTemplateChecks", () => {
  it("injects prUrl into every check type that needs it", () => {
    const expanded = expandWatchPlanTemplateChecks(
      [
        { type: "pr_ci", params: {} },
        { type: "pr_merge", params: {} },
        { type: "workflow_on_sha", params: { workflowName: "quality-release", branch: "rc" } },
        { type: "npm_version", params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v" } },
      ],
      PR_URL,
    );
    expect(expanded).toEqual([
      { type: "pr_ci", params: { prUrl: PR_URL } },
      { type: "pr_merge", params: { prUrl: PR_URL } },
      { type: "workflow_on_sha", params: { workflowName: "quality-release", branch: "rc", prUrl: PR_URL } },
      { type: "npm_version", params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v", prUrl: PR_URL } },
    ]);
  });

  it("leaves checks with no prUrl parameter untouched", () => {
    const expanded = expandWatchPlanTemplateChecks(
      [{ type: "external_service", params: { serviceName: "npm registry" } }],
      PR_URL,
    );
    expect(expanded).toEqual([{ type: "external_service", params: { serviceName: "npm registry" } }]);
  });

  it("produces a check list the ad-hoc watch plan schema accepts", () => {
    const expanded = expandWatchPlanTemplateChecks([{ type: "pr_ci", params: {} }], PR_URL);
    expect(() => watchPlanTemplateCheckSpecSchema).not.toThrow();
    expect(expanded[0]).toMatchObject({ type: "pr_ci", params: { prUrl: PR_URL } });
  });
});

describe("watchPlanTemplateCheckSpecSchema", () => {
  it("rejects a template check carrying prUrl (prUrl is supplied only when the template is armed)", () => {
    const result = watchPlanTemplateCheckSpecSchema.safeParse({ type: "pr_ci", params: { prUrl: PR_URL } });
    expect(result.success).toBe(false);
  });

  it("accepts a pr_ci template check with no params", () => {
    expect(watchPlanTemplateCheckSpecSchema.safeParse({ type: "pr_ci", params: {} }).success).toBe(true);
  });
});

describe("createWatchPlanTemplateRequestSchema", () => {
  it("accepts a named, ordered check list", () => {
    const result = createWatchPlanTemplateRequestSchema.safeParse({
      name: "PR microvac -> rc",
      checks: [
        { type: "pr_ci", params: {} },
        { type: "pr_merge", params: {} },
        { type: "workflow_on_sha", params: { workflowName: "quality-release", branch: "rc" } },
        { type: "npm_version", params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v" } },
      ],
      isDefault: true,
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty check list", () => {
    expect(createWatchPlanTemplateRequestSchema.safeParse({ name: "Empty", checks: [] }).success).toBe(false);
  });
});

describe("updateWatchPlanTemplateRequestSchema", () => {
  it("rejects an empty body", () => {
    expect(updateWatchPlanTemplateRequestSchema.safeParse({}).success).toBe(false);
  });

  it("accepts a partial update (isDefault only)", () => {
    expect(updateWatchPlanTemplateRequestSchema.safeParse({ isDefault: true }).success).toBe(true);
  });
});
