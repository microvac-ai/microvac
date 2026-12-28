// @ts-check
/**
 * Routes of the `sales` plugin (Microvac ADR 0022), served by the core below
 * `/companies/:companyId/sales` while the plugin runs. The core checks the
 * access; this file validates, calls the desk and logs. Only a human
 * activates a mandate, through its decision card. `POST /publications` is the
 * publication tool agents call: the mandate guard of the desk decides.
 */
import { z } from "zod";
import { SalesError } from "./desk.js";

const CHANNELS = /** @type {const} */ (["bluesky", "youtube"]);
const slug = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, digits and dashes");

const productSchema = z
  .object({
    id: slug,
    name: z.string().trim().min(1).max(120),
    gumroadProductId: z.string().trim().min(1).max(200).nullable(),
    goalId: z.string().uuid().nullable(),
    pageUrl: z.string().trim().url().max(500),
    utmPrefix: slug,
  })
  .strict();

const settingsSchema = z
  .object({
    products: z.array(productSchema).max(50),
    quotas: z
      .object({
        elevenlabsCharsPerMonth: z.number().int().min(0).max(10_000_000),
        agentRunsPerMonth: z.number().int().min(0).max(100_000),
        alertRatio: z.number().min(0.1).max(1),
        salesAgentId: z.string().uuid().nullable(),
      })
      .strict(),
  })
  .strict();

const mandateSchema = z
  .object({
    productId: z.string().trim().min(1).max(40),
    target: z.string().trim().min(1).max(1000),
    offer: z.string().trim().min(1).max(1000),
    tone: z.string().trim().min(1).max(500),
    channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length),
    maxPerWeek: z.partialRecord(z.enum(CHANNELS), z.number().int().min(0).max(100)),
    calibration: z.boolean().optional(),
  })
  .strict();

const submitSchema = z.object({ issueId: z.string().uuid() }).strict();

const voiceSchema = z.object({ characters: z.number().int().min(1).max(1_000_000) }).strict();

const publicationSchema = z
  .object({
    mandateId: z.string().trim().min(1).max(100),
    channel: z.string().trim().min(1).max(40),
    contentId: z.string().trim().regex(/^[A-Za-z0-9._-]{1,80}$/, "letters, digits, dot, dash and underscore"),
    text: z.string().trim().min(1).max(5000),
    title: z.string().trim().min(1).max(100).nullable().optional(),
    videoAssetId: z.string().uuid().nullable().optional(),
    langs: z.array(z.string().trim().min(2).max(10)).max(3).optional(),
  })
  .strict();

/**
 * @typedef {{ type: "agent", agentId: string } | { type: "board", userId: string }} Actor
 * @typedef {{
 *   companyId: string, params: Record<string, string>, query: Record<string, unknown>, body: unknown, actor: Actor,
 *   log(action: string, entry: { entityType?: string, entityId?: string, details?: Record<string, unknown> }): Promise<void>,
 * }} RouteRequest
 * @typedef {{ method: "get" | "post" | "put", path: string, access: "company" | "boardOrAgent" | "board", run(request: RouteRequest): Promise<unknown> }} Route
 */

/** A failure of Gumroad, Bluesky or YouTube is a 502 for the caller. @param {unknown} error */
function readable(error) {
  return error instanceof Error && error.name === "ProviderError" ? new SalesError(502, "provider_failed", error.message) : error;
}

/** @param {Route} route @returns {Route} */
function withReadableErrors(route) {
  return {
    ...route,
    run: (request) =>
      route.run(request).catch((error) => {
        throw readable(error);
      }),
  };
}

/** @param {import("./desk.js").SalesDesk} desk @returns {Route[]} */
function mandateRoutes(desk) {
  return [
    {
      method: "post",
      path: "/mandates",
      access: "boardOrAgent",
      async run({ companyId, body, log }) {
        const mandate = await desk.createMandate(companyId, mandateSchema.parse(body));
        const { id, productId, channels, maxPerWeek, calibration } = mandate;
        await log("mandate_created", { details: { mandateId: id, productId, channels, maxPerWeek, calibration } });
        return mandate;
      },
    },
    {
      method: "post",
      path: "/mandates/:mandateId/submit",
      access: "boardOrAgent",
      async run({ companyId, params, body, log }) {
        const { issueId } = submitSchema.parse(body);
        const mandate = await desk.submitMandate(companyId, params.mandateId, issueId);
        const details = { mandateId: mandate.id, interactionId: mandate.validationInteractionId };
        await log("mandate_submitted", { entityType: "issue", entityId: issueId, details });
        return mandate;
      },
    },
    {
      method: "post",
      path: "/mandates/:mandateId/end",
      access: "board",
      async run({ companyId, params, log }) {
        const mandate = await desk.endMandate(companyId, params.mandateId);
        await log("mandate_ended", { details: { mandateId: mandate.id } });
        return mandate;
      },
    },
  ];
}

/** @param {import("./desk.js").SalesDesk} desk @returns {Route[]} */
export function salesRoutes(desk) {
  /** @type {Route[]} */
  const routes = [
    {
      method: "get",
      path: "/",
      access: "company",
      run: async ({ companyId, query }) => desk.overview(companyId, { refresh: query.refresh === "1" }),
    },
    {
      method: "put",
      path: "/settings",
      access: "board",
      async run({ companyId, body, log }) {
        const settings = settingsSchema.parse(body);
        await desk.saveSettings(companyId, settings);
        await log("settings_updated", { details: { productIds: settings.products.map((product) => product.id), quotas: settings.quotas } });
        return desk.overview(companyId);
      },
    },
    ...mandateRoutes(desk),
    {
      method: "post",
      path: "/quotas/elevenlabs",
      access: "boardOrAgent",
      async run({ companyId, body, log }) {
        const { characters } = voiceSchema.parse(body);
        const usage = await desk.reserveVoice(companyId, characters);
        await log("voice_reserved", { details: { characters } });
        return usage;
      },
    },
    {
      method: "post",
      path: "/publications",
      access: "boardOrAgent",
      async run({ companyId, actor, body, log }) {
        const input = publicationSchema.parse(body);
        const result = await desk.publish(companyId, actor, input);
        const { mandateId, channel, contentId } = input;
        const outcome = result.published
          ? { url: result.publication.url, trackedUrl: result.publication.trackedUrl }
          : { code: result.code, reason: result.reason };
        await log(result.published ? "content_published" : "publication_refused", { details: { mandateId, channel, contentId, ...outcome } });
        return result;
      },
    },
  ];
  return routes.map(withReadableErrors);
}
