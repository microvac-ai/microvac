// @ts-check
/**
 * Host face of the `task-routing` plugin (ADR 0016, `docs/microvac/task-routing.md`):
 * routes `todo` tasks created without assignee to an agent, a project and run
 * settings, through the server's task routing port (`taskRoutingPort`), which
 * it opens in its own context: the port runs only while the plugin does.
 * Triggers: company live events, plus a sweep every `sweepMinutes`. It also
 * fills the `issue.runSettings.check` hook point with each company's model
 * allowlist, and, for reserved projects (ADR 0021), `issue.assignment.check`
 * (agents may not assign outside them) and `issue.wakePrompt.sections` (the
 * routing refusal instruction). Per-company settings live in the plugin's panel
 * (Settings › Plugins › Task routing); the client face (`src/client.tsx`,
 * built into `lib/client.js`) draws it.
 *
 *     # microvac.yml
 *     - id: task-routing
 *       name: "@microvac/plugin-task-routing"
 *       config:
 *         quotaCommand: [hermes, usage, --provider, "{provider}", --json]
 *
 * `quotaCommand` (optional) reads a provider's quota so routing never picks a
 * model whose provider is over the company's quota limit (MON-1368).
 */
import z from "@deepseek-ai/schemastery";
import { checkRunSettings } from "./allowlist.js";
import { createUsageReader } from "./quotas.js";
import { checkAssignment, refusalSections } from "./reservations.js";
import { TaskRouter } from "./router.js";

export const name = "@microvac/plugin-task-routing";

export const inject = ["hooks", "microvacPorts"];

export const Config = z.object({
  sweepMinutes: z
    .natural()
    .default(10)
    .description("Minutes between two sweeps for tasks the event path missed. 0: no sweep."),
  quotaCommand: z
    .array(z.string())
    .default([])
    .description(
      'Command printing a provider\'s usage as JSON ({ windows: [{ used_percent }] }), "{provider}" replaced, run without a shell. Empty: quotas unknown.',
    ),
});

/**
 * @typedef {import("./router.js").TaskRoutingPort & {
 *   subscribe(listener: (event: { companyId: string, type: string, payload: Record<string, unknown> }) => void): () => void,
 *   whenAttached(start: () => void): () => void,
 *   routedAwaitingAnswer(companyId: string, issueId: string, agentId: string): Promise<boolean>,
 * }} HostPort
 * @typedef {{
 *   hooks: { register(name: string, handler: (value: any, context: any) => any): unknown },
 *   microvacPorts: { open(name: "taskRoutingPort"): HostPort },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} TaskRoutingContext
 */

/**
 * @param {TaskRoutingContext} ctx
 * @param {{ sweepMinutes?: number, quotaCommand?: string[] }} [config]
 */
export function apply(ctx, config = {}) {
  const port = ctx.microvacPorts.open("taskRoutingPort");
  ctx.hooks.register("issue.runSettings.check", (value, context) =>
    checkRunSettings(value, context, (companyId) => port.settings(companyId)),
  );
  ctx.hooks.register("issue.assignment.check", (value, context) => checkAssignment(value, context, port));
  ctx.hooks.register("issue.wakePrompt.sections", (value, context) => refusalSections(value, context, port));
  /** @type {TaskRouter | null} */
  let router = null;
  // A task created already assigned: its run settings are chosen before the
  // agent's first wake (MON-1664); the server bounds the wait.
  ctx.hooks.register("issue.assignmentWake.before", async (value, context) => {
    const companyId = context?.companyId;
    const issueId = context?.issueId;
    if (router && typeof companyId === "string" && typeof issueId === "string") await router.settle(companyId, issueId);
    return value;
  });
  ctx.effect(() => {
    // The router reads the database, so it waits until the server attaches one.
    /** @type {(() => void) | null} */
    let stopRouter = null;
    const detach = port.whenAttached(() => {
      if (stopRouter) return;
      const started = new TaskRouter(port, { usage: createUsageReader({ command: config.quotaCommand ?? [] }) });
      router = started;
      const unsubscribe = port.subscribe((event) => started.handleEvent(event));
      const minutes = config.sweepMinutes ?? 10;
      const timer = minutes > 0 ? setInterval(() => void started.sweep(), minutes * 60_000) : undefined;
      timer?.unref?.();
      // A first sweep shortly after start picks up what arrived while the server was down.
      const first = setTimeout(() => void started.sweep(), 30_000);
      first.unref?.();
      stopRouter = () => {
        clearTimeout(first);
        if (timer) clearInterval(timer);
        unsubscribe();
        started.stop();
        if (router === started) router = null;
      };
    });
    return () => {
      detach();
      stopRouter?.();
      stopRouter = null;
    };
  }, "task-routing/router");
}
