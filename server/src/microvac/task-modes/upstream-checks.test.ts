import { forgetTaskModeBasesForTests, antigravitySwarmWorkModeAllows, rememberTaskModeBase } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildPaperclipTaskMarkdown, NATIVE_PLAN_REVIEW_DIRECTIVE } from "../../services/heartbeat/task-markdown.js";
import { resolveNativeRuntimeMode } from "../../services/native-runtime/runtime-mode.js";

// Upstream checks read the base mode of a plugin mode (ADR 0018, hook point rule).
const issue = { id: "task-1", identifier: "TEST-1", title: "Shape the launch" };

describe("upstream checks on a plugin task mode", () => {
  afterEach(() => forgetTaskModeBasesForTests());

  it("treats a plugin mode as its base mode in the task markdown", () => {
    rememberTaskModeBase("wayfinder.grilling", "ask");
    rememberTaskModeBase("acme.plan", "planning");
    rememberTaskModeBase("wayfinder.delivery", "standard");
    const routine = (workMode: string) =>
      buildPaperclipTaskMarkdown({ issue: { ...issue, workMode }, routineSuggestionsEnabled: true });
    expect(routine("wayfinder.grilling")).not.toContain("Routine offer:");
    expect(routine("wayfinder.delivery")).toContain("Routine offer:");
    expect(buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "acme.plan" }, nativeRunner: true }))
      .toContain(NATIVE_PLAN_REVIEW_DIRECTIVE);
  });

  it("runs a task whose plugin is gone as a standard task", () => {
    expect(buildPaperclipTaskMarkdown({ issue: { ...issue, workMode: "gone.mode" }, routineSuggestionsEnabled: true }))
      .toContain("Routine offer:");
    expect(antigravitySwarmWorkModeAllows("gone.mode")).toBe(true);
    expect(antigravitySwarmWorkModeAllows(null)).toBe(false);
    rememberTaskModeBase("wayfinder.grilling", "ask");
    expect(antigravitySwarmWorkModeAllows("wayfinder.grilling")).toBe(false);
  });

  it("lets the Paperclip Runner take a plugin mode but not a malformed one", () => {
    const eligible = {
      enabled: true,
      runtimeConfig: {},
      adapterConfig: { provider: "codex" },
      agent: { status: "running", adapterType: "paperclip_runner" },
      target: { kind: "local" },
      workspaceId: "workspace",
    } as const;
    expect(resolveNativeRuntimeMode({ ...eligible, issue: { id: "i", workMode: "wayfinder.grilling" } }))
      .toMatchObject({ kind: "native" });
    expect(() => resolveNativeRuntimeMode({ ...eligible, issue: { id: "i", workMode: "unsupported_mode" } })).toThrow();
  });
});
