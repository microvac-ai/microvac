import { isIP } from "node:net";
import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacPushStatus } from "@paperclipai/shared";
import { conflict, forbidden } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { activePushNotifier, attachPushDatabase, type PushNotifier } from "./notifier.js";

/**
 * Board users subscribe their own browsers to push notifications. A
 * subscription belongs to the signed-in user and grants nothing; the notifier
 * only sends it issues of companies the user is a member of.
 */

const BLOCKED_HOSTS = /(^|\.)(localhost|local|internal|home\.arpa)$/i;

/**
 * The server posts to the endpoint the browser gave, so it must look like a
 * push service: HTTPS on a public DNS name, never an IP literal or a local name.
 */
export function isAcceptablePushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return url.protocol === "https:" && !url.username && !url.password && host.includes(".") && isIP(host) === 0 && !BLOCKED_HOSTS.test(host);
}


const subscriptionSchema = z
  .object({
    endpoint: z.string().max(2048).refine(isAcceptablePushEndpoint, "Endpoint must be an HTTPS push service URL"),
    // P-256 public key (65 bytes) and auth secret (16 bytes), base64url without padding.
    keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }).strict(),
  })
  .strict();

const endpointSchema = z.object({ endpoint: z.string().max(2048) }).strict();

function boardUserId(req: Request): string {
  if (req.actor.type !== "board" || !req.actor.userId) throw forbidden("Board user required");
  return req.actor.userId;
}

export function microvacPushRoutes(db: Db, deps: { notifier?: () => PushNotifier | null } = {}) {
  attachPushDatabase(db);
  const notifierOf = deps.notifier ?? activePushNotifier;
  const running = () => {
    const notifier = notifierOf();
    if (!notifier) throw conflict("Push notifications are off on this instance", { code: "push_disabled" });
    return notifier;
  };
  const router = Router();

  router.get("/microvac/push", async (req, res) => {
    const userId = boardUserId(req);
    const notifier = notifierOf();
    const endpoint = typeof req.query.endpoint === "string" ? req.query.endpoint : null;
    const status: MicrovacPushStatus = notifier
      ? {
          enabled: true,
          publicKey: (await notifier.store.vapidKeys()).publicKey,
          reasons: notifier.reasons,
          subscribed: endpoint ? await notifier.store.hasSubscription(userId, endpoint) : false,
        }
      : { enabled: false, publicKey: null, reasons: [], subscribed: false };
    res.json(status);
  });

  router.post("/microvac/push/subscriptions", validate(subscriptionSchema), async (req, res) => {
    const userId = boardUserId(req);
    const notifier = running();
    await notifier.store.subscribe(userId, req.body as z.infer<typeof subscriptionSchema>);
    // Companies not watched while nobody was subscribed start from what they have now.
    void notifier.sweep();
    res.status(201).json({ subscribed: true });
  });

  router.delete("/microvac/push/subscriptions", validate(endpointSchema), async (req, res) => {
    const userId = boardUserId(req);
    await running().store.unsubscribe((req.body as z.infer<typeof endpointSchema>).endpoint, userId);
    res.status(204).end();
  });

  /** Sends a test notification to the caller's own subscription. */
  router.post("/microvac/push/test", validate(endpointSchema), async (req, res) => {
    const userId = boardUserId(req);
    const notifier = running();
    const { endpoint } = req.body as z.infer<typeof endpointSchema>;
    const subscriptions = (await notifier.store.subscriptionsOf([userId])).filter((entry) => entry.endpoint === endpoint);
    if (subscriptions.length === 0) throw conflict("This browser is not subscribed", { code: "push_not_subscribed" });
    const [outcome] = await notifier.deliver(subscriptions, {
      title: "Microvac",
      body: "Notifications work on this device.",
      url: "/",
      tag: "microvac-push-test",
    });
    res.json({ outcome });
  });

  return router;
}
