import type { Context } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { activeConfigStores } from "../config/stores.js";
import { DaneelRegistry } from "./registry.js";

/**
 * The Daneel plugin (ADR 0013): an in-process Cordis plugin, listed in
 * `microvac.yml` as `cordis:microvac/daneel`. It holds the company's Daneel
 * agents and makes each one an implicit holder of Configure Microvac. The
 * agent itself is a regular company agent, provisioned by an instance admin
 * from Settings > Plugins > Guardrails, with the Daneel skill as instructions.
 */

export const DANEEL_PLUGIN_NAME = "microvac/daneel";

export interface DaneelConfig {
  codeChangeAssignee: string;
  defaultAdapterType: string;
}

export const Config: z<DaneelConfig> = z.object({
  codeChangeAssignee: z
    .string()
    .default("")
    .description(
      "Agent (id or exact name, in the company of the request) that code change issues are assigned to. Empty: the issues stay unassigned.",
    ),
  defaultAdapterType: z
    .string()
    .default("hermes_local")
    .description("Adapter a new Daneel agent uses. Change the agent's adapter afterwards on its page."),
});

export interface ActiveDaneel {
  registry: DaneelRegistry;
  config: DaneelConfig;
}

let active: ActiveDaneel | null = null;

/** The running plugin, or null when `microvac.yml` does not list it. */
export function activeDaneel(): ActiveDaneel | null {
  return active;
}

export function daneelPlugin(registryFile: string) {
  return {
    name: DANEEL_PLUGIN_NAME,
    Config,
    apply(ctx: Context, config: DaneelConfig) {
      const state: ActiveDaneel = { registry: new DaneelRegistry(registryFile), config };
      ctx.effect(() => {
        active = state;
        const unregister = activeConfigStores()?.grants.addImplicitHolder((agent) => state.registry.isDaneel(agent));
        return () => {
          unregister?.();
          if (active === state) active = null;
        };
      }, DANEEL_PLUGIN_NAME);
    },
  };
}
