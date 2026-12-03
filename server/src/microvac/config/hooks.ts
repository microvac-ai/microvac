import path from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type {
  InstanceSettings,
  MicrovacConfigActor,
  PatchInstanceExperimentalSettings,
  PatchInstanceGeneralSettings,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import type { getActorInfo } from "../../routes/authz.js";
import { instanceKeys, type InstanceSection } from "./catalog.js";
import { ConfigJournal, mountConfigJournal } from "./journal.js";
import { diffKeys } from "./service.js";
import { createConfigStores, mountConfigStores, settleConfirmations } from "./stores.js";

/** How often answered confirmations are applied (also on every confirmation list). */
export const CONFIRMATION_SETTLE_SECONDS = 15;

/**
 * Hook points through which the upstream instance settings routes write, so
 * a save from the upstream settings pages lands in the configuration journal
 * (ADR 0013) without the routes knowing about it.
 */

type ActorInfo = ReturnType<typeof getActorInfo>;

interface InstanceWriteContext {
  actor: ActorInfo;
  /** Reads the section as the route's GET answers it. */
  current: () => Promise<object>;
}

declare module "../kernel/hooks.js" {
  interface HookPoints {
    /** Wraps the write behind `PATCH /instance/settings/general`. */
    "instance-settings/general-write": {
      value: (patch: PatchInstanceGeneralSettings) => Promise<InstanceSettings>;
      context: InstanceWriteContext;
    };
    /** Wraps the write behind `PATCH /instance/settings/experimental`. */
    "instance-settings/experimental-write": {
      value: (patch: PatchInstanceExperimentalSettings) => Promise<InstanceSettings>;
      context: InstanceWriteContext;
    };
  }
}

/** The journal's view of a request actor. */
export function configActor(actor: ActorInfo): MicrovacConfigActor {
  if (actor.actorType === "agent") {
    return { type: "agent", id: actor.actorId, agentId: actor.agentId, runId: actor.runId };
  }
  return { type: actor.actorSource === "mcp_oauth" ? "mcp" : "user", id: actor.actorId };
}

/**
 * Wraps an upstream section write: reads the section before, writes, then
 * journals the keys that changed. A journal failure is logged; the write,
 * already committed, still answers.
 */
export function journaledInstanceWrite<P>(
  journal: () => ConfigJournal | null,
  section: InstanceSection,
  write: (patch: P) => Promise<InstanceSettings>,
  context: InstanceWriteContext,
): (patch: P) => Promise<InstanceSettings> {
  return async (patch) => {
    const before = (await context.current()) as Record<string, unknown>;
    const updated = await write(patch);
    const target = journal();
    if (target) {
      const after = updated[section] as unknown as Record<string, unknown>;
      try {
        await target.append(
          diffKeys(instanceKeys(section, before), instanceKeys(section, after), {
            actor: configActor(context.actor),
            origin: "direct",
          }),
        );
      } catch (error) {
        logger.warn({ err: error, section }, "instance settings change could not be journaled");
      }
    }
    return updated;
  };
}

/**
 * Kernel plugin owning the configuration journal and its private stores
 * (policy, grants, confirmations): mounts them for the config routes,
 * journals the upstream instance settings writes, and applies answered
 * confirmations every `settleSeconds`.
 */
export function configJournalPlugin(filename: string, options: { settleSeconds?: number } = {}) {
  return {
    name: "microvac/config-journal",
    inject: ["hooks"],
    apply(ctx: Context) {
      const journal = new ConfigJournal(filename);
      ctx.effect(() => mountConfigJournal(journal), "microvac/config-journal");
      const stores = createConfigStores(path.dirname(filename));
      ctx.effect(() => mountConfigStores(stores), "microvac/config-stores");
      const settleSeconds = options.settleSeconds ?? CONFIRMATION_SETTLE_SECONDS;
      if (settleSeconds > 0) {
        ctx.effect(() => {
          const timer = setInterval(() => {
            settleConfirmations().catch((error) => logger.warn({ err: error }, "configuration confirmations could not be settled"));
          }, settleSeconds * 1000);
          timer.unref?.();
          return () => clearInterval(timer);
        }, "microvac/config-confirmations");
      }
      const current = () => journal;
      ctx.hooks.register("instance-settings/general-write", (write, context) =>
        journaledInstanceWrite(current, "general", write, context),
      );
      ctx.hooks.register("instance-settings/experimental-write", (write, context) =>
        journaledInstanceWrite(current, "experimental", write, context),
      );
    },
  };
}
