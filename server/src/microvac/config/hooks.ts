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
import { subscribeAllCompanyLiveEvents } from "../../services/live-events.js";
import { createConfigStores, mountConfigStores, settleConfirmations } from "./stores.js";

/** Delay between an activity (such as an answered card) and applying answered confirmations. */
export const CONFIRMATION_SETTLE_DELAY_MS = 1000;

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
 * confirmations after each logged activity (an answered card logs one),
 * without a polling timer.
 */
export function configJournalPlugin(filename: string, options: { settleDelayMs?: number } = {}) {
  return {
    name: "microvac/config-journal",
    inject: ["hooks"],
    apply(ctx: Context) {
      const journal = new ConfigJournal(filename);
      ctx.effect(() => mountConfigJournal(journal), "microvac/config-journal");
      const stores = createConfigStores(path.dirname(filename));
      ctx.effect(() => mountConfigStores(stores), "microvac/config-stores");
      ctx.effect(() => {
        // An answered card logs an activity: apply the answers shortly after.
        let debounce: NodeJS.Timeout | null = null;
        const unsubscribe = subscribeAllCompanyLiveEvents((event) => {
          if (event.type !== "activity.logged" || debounce) return;
          debounce = setTimeout(() => {
            debounce = null;
            settleConfirmations().catch((error) => logger.warn({ err: error }, "configuration confirmations could not be settled"));
          }, options.settleDelayMs ?? CONFIRMATION_SETTLE_DELAY_MS);
          debounce.unref?.();
        });
        return () => {
          if (debounce) clearTimeout(debounce);
          unsubscribe();
        };
      }, "microvac/config-confirmations");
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
