// @ts-check
/**
 * Bitwarden Password Manager as a secret vault (Microvac ADR 0023). A
 * trusted Microvac plugin: it provides the `bitwarden_password_manager`
 * secret provider through the kernel `secretProviders` service, so the
 * provider exists only while the plugin runs. Off by default:
 *
 *     # microvac.yml
 *     - id: bitwarden
 *       name: "@microvac/plugin-bitwarden"
 *       config:
 *         bwPath: /usr/local/bin/bw   # optional; else `bw` on the PATH, else the pinned release
 *         download: true              # optional; false forbids the download of the pinned release
 */
import path from "node:path";
import { createBinaryResolver } from "./binary.js";
import { createBwClient } from "./cli.js";
import { createBitwardenProvider, PROVIDER_ID, SYNC_INTERVAL_MS } from "./provider.js";

export const name = "@microvac/plugin-bitwarden";

export const inject = ["secretProviders"];

/**
 * @typedef {{
 *   secretProviders: {
 *     provide(provider: any): () => void,
 *     host: import("./provider.js").PluginHost,
 *     errors: import("./provider.js").ProviderDeps["errors"],
 *   },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} BitwardenContext
 * @typedef {{ bwPath?: string | null, download?: boolean }} BitwardenConfig
 */

/**
 * @param {BitwardenContext} ctx
 * @param {BitwardenConfig} [config]
 */
export function apply(ctx, config = {}) {
  const { host, errors } = ctx.secretProviders;
  const binary = createBinaryResolver({
    configuredPath: config.bwPath ?? null,
    download: config.download !== false,
    binDir: path.join(host.dataDir(PROVIDER_ID), "bin"),
  });
  const provider = createBitwardenProvider({
    host,
    errors,
    bw: (appDataDir) => createBwClient({ binary, appDataDir }),
  });
  ctx.effect(() => {
    const remove = ctx.secretProviders.provide(provider);
    const timer = setInterval(() => void provider.syncUnlocked(), SYNC_INTERVAL_MS);
    timer.unref?.();
    return () => {
      clearInterval(timer);
      provider.sealAll();
      remove();
    };
  }, "bitwarden/provider");
}
