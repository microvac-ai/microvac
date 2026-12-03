// @ts-check
/**
 * Host face of the `decisions-native` plugin: nothing to configure or start.
 * Its client face (`src/client.tsx`, built into `lib/client.js`) provides the
 * Microvac Decisions page, its navigation count and the answer-first
 * interaction card through the page slots (`docs/microvac/decisions.md`).
 * Enable `decisions-classic` instead to get the upstream page back.
 *
 *     # microvac.yml
 *     - id: decisions-native
 *       name: "@microvac/plugin-decisions-native"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-decisions-native";

export const Config = z.object({});

export function apply() {}
