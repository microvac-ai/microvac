// @ts-check
/**
 * Host face of the `blocked` plugin. Its client face (`src/client.tsx`, built
 * into `lib/client.js`) provides the Blocked page (`/:prefix/blocked`), its
 * count and a `blocked` bottom bar entry (`docs/microvac/decisions.md`).
 * `reportToAgentId` is volatile, so `dsh-client-modules` syncs it to the
 * client face: the agent "Report to agent" assigns its subtask to. Unset,
 * the company's Daneel takes it (ADR 0013); with no Daneel, the action is
 * hidden.
 *
 *     # microvac.yml
 *     - id: blocked
 *       name: "@microvac/plugin-blocked"
 *       config:
 *         reportToAgentId: 4f0c…
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-blocked";

export const Config = z.object({
  reportToAgentId: z
    .string()
    .default("")
    .volatile()
    .description('Agent id "Report to agent" assigns a subtask to on the Blocked page. Empty: the company\'s Daneel, or no action without one.'),
});

/** The host face has nothing to start. */
export function apply() {}
