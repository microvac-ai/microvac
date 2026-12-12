import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { HookRegistry } from "./kernel/hooks.js";
import { assertAgentRunSettingsAllowed, runSettingsChoice } from "./run-settings-policy.js";

describe("runSettingsChoice", () => {
  it("reads the model and the effort the overrides set", () => {
    expect(runSettingsChoice({ adapterConfig: { model: "claude-sonnet-5", reasoningEffort: "high" } })).toEqual({
      model: "claude-sonnet-5",
      effort: "high",
    });
    expect(runSettingsChoice({ adapterConfig: { effort: "low" } })).toEqual({ model: null, effort: "low" });
  });

  it("ignores overrides that set no run settings", () => {
    expect(runSettingsChoice(null)).toBeNull();
    expect(runSettingsChoice({ useProjectWorkspace: true })).toBeNull();
    expect(runSettingsChoice({ adapterConfig: { model: "  " } })).toBeNull();
  });
});

describe("assertAgentRunSettingsAllowed", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function bootWithAllowlist() {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("issue.runSettings.check", (value, context) =>
      context.runSettings.model === "opus"
        ? value
        : { status: "rejected" as const, message: "not allowed", allowed: [{ model: "opus", effort: null }] },
    );
  }

  const overrides = { adapterConfig: { model: "gpt" } };

  it("refuses an agent's run settings outside the allowlist with 422 and the list", async () => {
    await bootWithAllowlist();
    await expect(
      assertAgentRunSettingsAllowed({ actor: { type: "agent", agentId: "a1" } }, "c1", overrides),
    ).rejects.toMatchObject({
      status: 422,
      details: { code: "run_settings_not_allowed", allowed: [{ model: "opus", effort: null }] },
    });
    await expect(
      assertAgentRunSettingsAllowed({ actor: { type: "agent", agentId: "a1" } }, "c1", {
        adapterConfig: { model: "opus" },
      }),
    ).resolves.toBeUndefined();
  });

  it("hands the assignee to the hook when it is an agent id", async () => {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    const seen: (string | null)[] = [];
    root.hooks.register("issue.runSettings.check", (value, context) => {
      seen.push(context.assigneeAgentId);
      return value;
    });
    const agent = { actor: { type: "agent", agentId: "a1" } };
    await assertAgentRunSettingsAllowed(agent, "c1", overrides, "0b9c1f4e-3d0a-4c47-9a53-0d2f1b8f6a11");
    await assertAgentRunSettingsAllowed(agent, "c1", overrides, "takumi");
    await assertAgentRunSettingsAllowed(agent, "c1", overrides);
    expect(seen).toEqual(["0b9c1f4e-3d0a-4c47-9a53-0d2f1b8f6a11", null, null]);
  });

  it("never limits board users", async () => {
    await bootWithAllowlist();
    await expect(assertAgentRunSettingsAllowed({ actor: { type: "board" } }, "c1", overrides)).resolves.toBeUndefined();
  });

  it("allows everything when no plugin answers", async () => {
    await expect(
      assertAgentRunSettingsAllowed({ actor: { type: "agent", agentId: "a1" } }, "c1", overrides),
    ).resolves.toBeUndefined();
  });
});
