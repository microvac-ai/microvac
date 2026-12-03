/**
 * Cordis face of the Hermes adapter package: the Microvac kernel loads it as
 * a plugin, and the plugin provides `hermes_local` and `hermes_gateway` to
 * the kernel's `adapters` service for as long as it runs. The server's
 * adapter registry does not import this package.
 */
import type { ServerAdapterModule } from "@paperclipai/adapter-utils";
import { createServerAdapter as createHermesGatewayServerAdapter } from "./gateway/index.js";
import { createServerAdapter as createHermesLocalServerAdapter } from "./index.js";

/** What the plugin needs from the kernel (the `adapters` service). */
export interface HermesPluginContext {
  adapters: {
    /** Registers `adapter` until the providing plugin stops; returns a function that removes it. */
    provide(adapter: ServerAdapterModule): () => void;
  };
}

export const name = "@paperclipai/hermes-paperclip-adapter";
export const inject = ["adapters"];

/** The adapter modules the plugin provides, with the host settings built-in adapters run with. */
export function hermesServerAdapters(): ServerAdapterModule[] {
  return [
    { ...createHermesLocalServerAdapter(), runtimeToolDelivery: "environment" },
    { ...createHermesGatewayServerAdapter(), runtimeToolDelivery: "invocation_context" },
  ];
}

export function apply(ctx: HermesPluginContext): void {
  for (const adapter of hermesServerAdapters()) ctx.adapters.provide(adapter);
}
