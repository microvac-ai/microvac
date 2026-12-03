// @ts-check
/**
 * Host face of the `openui-cards` plugin (ADR 0015, `docs/microvac/openui-cards.md`):
 * fills the `interaction.pluginCard.validate` hook for cards whose
 * `payload.plugin` is `openui-cards`. At creation it parses the OpenUI Lang
 * body against the card library and declares the card's buttons as its
 * actions (none: a presentation card); at `/respond` it checks the values
 * against the card's fields and writes the readable summary.
 * Its client face (`src/client.tsx`, built into `lib/client.js`) draws the cards.
 *
 *     # microvac.yml
 *     - id: openui-cards
 *       name: "@microvac/plugin-openui-cards"
 */
import z from "@deepseek-ai/schemastery";
import { PLUGIN_KEY } from "./library.js";
import { checkAnswer, checkCard } from "./validate.js";

export const name = "@microvac/plugin-openui-cards";

export const inject = ["hooks"];

export const Config = z.object({});

/**
 * @typedef {{ status: "unhandled" } | { status: "valid", actions?: string[], summary?: string | null } | { status: "invalid", errors: string[] }} Verdict
 * @typedef {{ phase: "create" | "respond", payload: { plugin: string, type: string, body: string }, response?: { actionId: string | null, values: Record<string, unknown>, note?: string | null } }} VerdictContext
 */

/**
 * The hook handler: answers only for this plugin's cards.
 * @param {Verdict} value
 * @param {VerdictContext} context
 * @returns {Verdict}
 */
export function validatePluginCard(value, context) {
  if (context.payload.plugin !== PLUGIN_KEY) return value;
  if (context.phase === "create") {
    const card = checkCard(context.payload.body);
    return card.ok ? { status: "valid", actions: card.buttons.map((button) => button.id) } : { status: "invalid", errors: card.errors };
  }
  if (!context.response) return { status: "invalid", errors: ["No answer to check."] };
  const answer = checkAnswer(context.payload.body, context.response);
  return answer.ok ? { status: "valid", summary: answer.summary } : { status: "invalid", errors: answer.errors };
}

/**
 * @param {{ hooks: { register(name: string, handler: (value: any, context: any) => any): unknown } }} ctx
 */
export function apply(ctx) {
  ctx.hooks.register("interaction.pluginCard.validate", validatePluginCard);
}
