import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { HttpError, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertBoard, assertBoardOrAgent, assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { logActivity } from "../../services/activity-log.js";
import type { StorageService } from "../../storage/types.js";
import { activeSalesDesk, attachSalesDatabase, type SalesActor, type SalesDeskApi } from "./port.js";

/**
 * Routes of the `sales` plugin (Microvac ADR 0022), served while the plugin
 * runs. Reading needs company access; settings are the board's; mandates
 * may be drafted by the board or an agent, and only a human activates one,
 * through its decision card. `POST …/sales/publications` is the publication
 * tool agents call: the plugin's mandate guard decides, the route only
 * authenticates, validates and logs.
 */

const CHANNELS = ["bluesky", "youtube"] as const;

const productSchema = z
  .object({
    id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, digits and dashes"),
    name: z.string().trim().min(1).max(120),
    gumroadProductId: z.string().trim().min(1).max(200).nullable(),
    goalId: z.string().uuid().nullable(),
    pageUrl: z.string().trim().url().max(500),
    utmPrefix: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, digits and dashes"),
  })
  .strict();

export const salesSettingsSchema = z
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

export const publicationSchema = z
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

/** The plugin's errors carry an HTTP status and a code. */
function asHttpError(error: unknown): unknown {
  if (error instanceof Error && error.name === "SalesError") {
    const { status, code } = error as Error & { status?: number; code?: string };
    return new HttpError(status ?? 422, error.message, { code });
  }
  if (error instanceof Error && error.name === "ProviderError") {
    return new HttpError(502, error.message, { code: "provider_failed" });
  }
  return error;
}

function salesActor(req: Request): SalesActor {
  const actor = getActorInfo(req);
  if (actor.actorType === "agent" && actor.agentId) return { type: "agent", agentId: actor.agentId };
  return { type: "board", userId: actor.actorId };
}

export function microvacSalesRoutes(db: Db, options: { storage?: StorageService | null } = {}) {
  attachSalesDatabase(db, options.storage ?? null);
  const router = Router();
  const base = "/companies/:companyId/sales";

  const desk = (): SalesDeskApi => {
    const served = activeSalesDesk();
    if (!served) throw notFound("The sales plugin is not enabled");
    return served;
  };

  const handle =
    (run: (req: Request, companyId: string, desk: SalesDeskApi) => Promise<unknown>) =>
    async (req: Request, res: import("express").Response) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      const served = desk();
      try {
        res.json(await run(req, companyId, served));
      } catch (error) {
        throw asHttpError(error);
      }
    };

  const log = async (req: Request, companyId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) => {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType,
      entityId,
      details,
    });
  };

  router.get(
    base,
    handle(async (req, companyId, served) => served.overview(companyId, { refresh: req.query.refresh === "1" })),
  );

  router.put(
    `${base}/settings`,
    validate(salesSettingsSchema),
    handle(async (req, companyId, served) => {
      assertBoard(req);
      const settings = req.body as z.infer<typeof salesSettingsSchema>;
      await served.saveSettings(companyId, settings);
      await log(req, companyId, "sales.settings_updated", "company", companyId, {
        productIds: settings.products.map((product) => product.id),
        quotas: settings.quotas,
      });
      return served.overview(companyId);
    }),
  );

  router.post(
    `${base}/mandates`,
    validate(mandateSchema),
    handle(async (req, companyId, served) => {
      assertBoardOrAgent(req);
      const mandate = await served.createMandate(companyId, req.body as Record<string, unknown>);
      await log(req, companyId, "sales.mandate_created", "company", companyId, {
        mandateId: mandate.id,
        productId: mandate.productId,
        channels: mandate.channels,
        maxPerWeek: mandate.maxPerWeek,
        calibration: mandate.calibration,
      });
      return mandate;
    }),
  );

  router.post(
    `${base}/mandates/:mandateId/submit`,
    validate(submitSchema),
    handle(async (req, companyId, served) => {
      assertBoardOrAgent(req);
      const { issueId } = req.body as z.infer<typeof submitSchema>;
      const mandate = await served.submitMandate(companyId, req.params.mandateId as string, issueId);
      await log(req, companyId, "sales.mandate_submitted", "issue", issueId, {
        mandateId: mandate.id,
        interactionId: mandate.validationInteractionId,
      });
      return mandate;
    }),
  );

  router.post(
    `${base}/mandates/:mandateId/end`,
    handle(async (req, companyId, served) => {
      assertBoard(req);
      const mandate = await served.endMandate(companyId, req.params.mandateId as string);
      await log(req, companyId, "sales.mandate_ended", "company", companyId, { mandateId: mandate.id });
      return mandate;
    }),
  );

  router.post(
    `${base}/quotas/elevenlabs`,
    validate(voiceSchema),
    handle(async (req, companyId, served) => {
      assertBoardOrAgent(req);
      const { characters } = req.body as z.infer<typeof voiceSchema>;
      const usage = await served.reserveVoice(companyId, characters);
      await log(req, companyId, "sales.voice_reserved", "company", companyId, { characters });
      return usage;
    }),
  );

  router.post(
    `${base}/publications`,
    validate(publicationSchema),
    handle(async (req, companyId, served) => {
      assertBoardOrAgent(req);
      const input = req.body as z.infer<typeof publicationSchema>;
      const result = await served.publish(companyId, salesActor(req), input);
      const publication = result.publication as Record<string, unknown> | undefined;
      await log(req, companyId, result.published ? "sales.content_published" : "sales.publication_refused", "company", companyId, {
        mandateId: input.mandateId,
        channel: input.channel,
        contentId: input.contentId,
        ...(publication ? { url: publication.url, trackedUrl: publication.trackedUrl } : { code: result.code, reason: result.reason }),
      });
      return result;
    }),
  );

  return router;
}
