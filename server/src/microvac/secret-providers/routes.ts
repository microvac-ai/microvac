import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { validate } from "../../middleware/validate.js";
import { assertBoard, assertCompanyAccess } from "../../routes/authz.js";
import { logActivity } from "../../services/activity-log.js";
import { heartbeatService } from "../../services/heartbeat.js";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";
import { runVaultAction } from "./actions.js";
import { attachSecretProvidersDatabase } from "./host.js";
import { sealedVaultNotifier } from "./sealed.js";
import { setSealedVaultNotifier } from "./sealed-notice.js";

const actionBodySchema = z.record(z.string(), z.unknown());

/**
 * Vault actions of plugin-provided secret providers (ADR 0023). The body may
 * carry credentials or an unlock password: its path is private in the HTTP
 * log policy (`isPrivateMicrovacPluginConfigHttpRequest`), and only the
 * action name reaches the activity log.
 */
export function microvacSecretProviderRoutes(
  db: Db,
  opts: { pluginWorkerManager?: PluginWorkerManager; attachHost?: boolean } = {},
) {
  if (opts.attachHost !== false) {
    const heartbeat = heartbeatService(db, { pluginWorkerManager: opts.pluginWorkerManager });
    attachSecretProvidersDatabase(db, { wakeup: (agentId, options) => heartbeat.wakeup(agentId, options) });
    setSealedVaultNotifier(sealedVaultNotifier(db));
  }
  const router = Router();

  router.post(
    "/microvac/companies/:companyId/secret-provider-configs/:configId/actions/:action",
    validate(actionBodySchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      const action = req.params.action as string;
      const userId = req.actor.userId ?? null;
      const outcome = await runVaultAction(db, {
        companyId,
        providerConfigId: req.params.configId as string,
        action,
        input: req.body as Record<string, unknown>,
        actorUserId: userId,
      });
      await logActivity(db, {
        companyId,
        actorType: "user",
        actorId: userId ?? "board",
        action: "secret_provider_config.action",
        entityType: "secret_provider_config",
        entityId: req.params.configId as string,
        details: { provider: outcome.provider, action, wokenRuns: outcome.woken },
      });
      res.json({ ...outcome.result, wokenRuns: outcome.woken });
    },
  );

  return router;
}
