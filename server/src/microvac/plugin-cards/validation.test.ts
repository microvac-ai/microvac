import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { HookRegistry } from "../kernel/hooks.js";
import { preparePluginCard, resolvePluginCardAnswer, summarizePluginCardAnswer } from "./validation.js";

const scope = { companyId: "c", issueId: "i", title: "Pick a plan" };
const payload = { plugin: "openui-cards", type: "openui", body: "root = Card([])" };

describe("plugin card validation hook (ADR 0015)", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function bootWithPlugin(
    handle: (phase: "create" | "respond") =>
      | { status: "valid"; actions?: string[]; summary?: string }
      | { status: "invalid"; errors: string[] },
  ) {
    const root = new Context();
    fibers.push(await root.plugin(HookRegistry));
    root.hooks.register("interaction.pluginCard.validate", (value, context) =>
      context.payload.plugin === "openui-cards" ? handle(context.phase) : value);
    return root;
  }

  it("refuses a card whose plugin is not active, naming the plugin", async () => {
    await expect(preparePluginCard(scope, payload)).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("openui-cards"),
    });
    await bootWithPlugin(() => ({ status: "valid" }));
    await expect(preparePluginCard(scope, { ...payload, plugin: "other" })).rejects.toMatchObject({
      status: 422,
      details: { code: "plugin_card_plugin_inactive", plugin: "other" },
    });
  });

  it("returns the plugin's errors so the agent can fix the card", async () => {
    await bootWithPlugin(() => ({ status: "invalid", errors: ["line 1: unknown component Foo"] }));
    await expect(preparePluginCard(scope, payload)).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("unknown component Foo"),
      details: { code: "plugin_card_invalid", errors: ["line 1: unknown component Foo"] },
    });
  });

  it("stores the declared actions, deduplicated", async () => {
    await bootWithPlugin(() => ({ status: "valid", actions: ["a", "b", "a"] }));
    await expect(preparePluginCard(scope, payload)).resolves.toEqual({ ...payload, actions: ["a", "b"] });
  });

  it("caps the body at 64 KB of UTF-8", async () => {
    await bootWithPlugin(() => ({ status: "valid" }));
    await expect(preparePluginCard(scope, { ...payload, body: "é".repeat(40 * 1024) })).rejects.toMatchObject({
      status: 422,
      details: { code: "plugin_card_too_large" },
    });
  });

  it("checks the action, lets the plugin check the values, and writes a readable summary", async () => {
    await bootWithPlugin((phase) => phase === "respond" ? { status: "valid" } : { status: "valid", actions: ["a"] });
    const stored = { ...payload, actions: ["a", "b"] };
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: "z", values: {} })).rejects.toMatchObject({
      details: { code: "plugin_card_invalid_action" },
    });
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: null, values: {} })).rejects.toMatchObject({
      details: { code: "plugin_card_invalid_action" },
    });
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: "b", values: { budget: 300 }, note: " ok " }))
      .resolves.toEqual({
        version: 1,
        actionId: "b",
        values: { budget: 300 },
        note: "ok",
        summaryMarkdown: "b · budget = 300\n\nok",
      });
  });

  it("keeps the plugin's own summary and rejection", async () => {
    let verdict: { status: "valid"; summary: string } | { status: "invalid"; errors: string[] } = {
      status: "valid",
      summary: "Option B · budget = 300",
    };
    await bootWithPlugin(() => verdict);
    const stored = { ...payload, actions: ["b"] };
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: "b", values: { budget: 300 } }))
      .resolves.toMatchObject({ summaryMarkdown: "Option B · budget = 300" });
    verdict = { status: "invalid", errors: ["budget must be a number"] };
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: "b", values: { budget: "x" } }))
      .rejects.toMatchObject({ details: { code: "plugin_card_invalid" } });
  });

  it("acknowledges a presentation card without its plugin", async () => {
    const stored = { ...payload, actions: [] };
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: null, values: {} })).resolves.toEqual({
      version: 1, actionId: null, values: {}, note: null, summaryMarkdown: "Seen",
    });
    await expect(resolvePluginCardAnswer(scope, stored, { actionId: "a", values: {} })).rejects.toMatchObject({
      details: { code: "plugin_card_invalid_action" },
    });
  });

  it("summarizes arrays and objects", () => {
    expect(summarizePluginCardAnswer({ actionId: "go", values: { tags: ["a", "b"], range: { min: 1 } } }))
      .toBe('go · tags = a, b · range = {"min":1}');
  });
});
