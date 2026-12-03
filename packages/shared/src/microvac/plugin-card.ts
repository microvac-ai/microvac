import { z } from "zod";

/**
 * Plugin cards (ADR 0015): one generic interaction kind, `plugin_card`, whose
 * body a plugin validates on the server (hook `interaction.pluginCard.validate`)
 * and draws in the client (Microvac UI card body registry).
 */

/** Size cap of a card body and of an answer's values, in UTF-8 bytes. */
export const PLUGIN_CARD_MAX_BYTES = 64 * 1024;

const pluginCardKeySchema = z.string().trim().min(1).max(120);

const pluginCardBaseSchema = z.object({
  plugin: pluginCardKeySchema,
  type: pluginCardKeySchema,
  body: z.string().min(1).max(PLUGIN_CARD_MAX_BYTES),
});

/**
 * What the agent sends: owning plugin key, card type, opaque body. Actions are
 * never taken from the agent: they start empty and the plugin declares them.
 */
export const createPluginCardPayloadSchema = pluginCardBaseSchema.transform((payload) => ({
  ...payload,
  actions: [] as string[],
}));

/**
 * What is stored. `actions` is set by the server from the plugin's validation:
 * an empty list makes a presentation card.
 */
export const pluginCardPayloadSchema = pluginCardBaseSchema.extend({
  actions: z.array(pluginCardKeySchema).max(64).default([]),
});

/** `/respond` body for a plugin card. `actionId: null` acknowledges a presentation card ("Seen"). */
export const respondPluginCardSchema = z.object({
  pluginCard: z.object({
    actionId: pluginCardKeySchema.nullable().default(null),
    values: z.record(z.string(), z.unknown()).default({}),
    note: z.string().trim().max(4000).nullable().optional(),
  }),
});

export const pluginCardResultSchema = z.object({
  version: z.literal(1),
  /** Set only when the card closed without an answer (skipped, withdrawn, issue closed). */
  outcome: z.enum(["skipped", "withdrawn", "issue_closed", "addressee_deleted"]).optional(),
  reason: z.string().nullable().optional(),
  actionId: z.string().nullable().default(null),
  values: z.record(z.string(), z.unknown()).default({}),
  note: z.string().nullable().default(null),
  /** Readable summary written to the thread (« Option B · budget = 300 »). */
  summaryMarkdown: z.string().nullable().default(null),
});

export type CreatePluginCardPayload = z.input<typeof createPluginCardPayloadSchema>;
export type PluginCardPayload = z.infer<typeof pluginCardPayloadSchema>;
export type RespondPluginCard = z.infer<typeof respondPluginCardSchema>;
export type PluginCardResult = z.infer<typeof pluginCardResultSchema>;

/** A card without declared actions only informs: no block, no wake-up, "Seen" records an empty answer. */
export function isPresentationPluginCard(payload: Pick<PluginCardPayload, "actions">): boolean {
  return payload.actions.length === 0;
}
