import { describe, expect, it } from "vitest";
import {
  createIssueThreadInteractionSchema,
  isPresentationPluginCard,
  pluginCardPayloadSchema,
  respondAnyIssueThreadInteractionSchema,
} from "../index.js";

const card = {
  kind: "plugin_card" as const,
  title: "Pick a plan",
  payload: { plugin: "openui-cards", type: "openui", body: "root = Card([])" },
};

describe("plugin card contract (ADR 0015)", () => {
  it("creates a plugin card with a required title and drops agent-sent actions", () => {
    const parsed = createIssueThreadInteractionSchema.parse({
      ...card,
      payload: { ...card.payload, actions: ["forged"] },
    });
    expect(parsed).toMatchObject({ kind: "plugin_card", title: "Pick a plan", continuationPolicy: "wake_assignee" });
    expect(parsed.payload).toEqual({ ...card.payload, actions: [] });
    expect(createIssueThreadInteractionSchema.safeParse({ ...card, title: undefined }).success).toBe(false);
    expect(createIssueThreadInteractionSchema.safeParse({ ...card, title: "  " }).success).toBe(false);
    expect(createIssueThreadInteractionSchema.safeParse({ ...card, payload: { ...card.payload, body: "" } }).success)
      .toBe(false);
  });

  it("treats a stored card without actions as a presentation card", () => {
    expect(isPresentationPluginCard(pluginCardPayloadSchema.parse(card.payload))).toBe(true);
    expect(isPresentationPluginCard(pluginCardPayloadSchema.parse({ ...card.payload, actions: ["go"] }))).toBe(false);
  });

  it("accepts either question answers or a plugin card answer on /respond", () => {
    expect(respondAnyIssueThreadInteractionSchema.parse({ pluginCard: {} })).toEqual({
      pluginCard: { actionId: null, values: {} },
    });
    expect(respondAnyIssueThreadInteractionSchema.parse({ pluginCard: { actionId: "b", values: { budget: 300 } } }))
      .toEqual({ pluginCard: { actionId: "b", values: { budget: 300 } } });
    expect(respondAnyIssueThreadInteractionSchema.parse({ answers: [] })).toEqual({ answers: [] });
    expect(respondAnyIssueThreadInteractionSchema.safeParse({}).success).toBe(false);
  });
});
