// @ts-check
/**
 * The `wayfinder` plugin (ADR 0018, `docs/microvac/task-modes.md`): official,
 * bundled, off by default. It registers four task modes through the kernel's
 * task mode registry (`taskModes`):
 *
 * - Wayfinder (`wayfinder.map`, base standard, skill `wayfinder`): maps an
 *   initiative and creates its children in the modes below;
 * - Grilling (`wayfinder.grilling`, base Ask, skill `grill-with-docs`): asks
 *   the human in batches of question cards and ends with a plan the core plan
 *   card validates;
 * - Research (`wayfinder.research`, base standard): result as a document;
 * - Delivery (`wayfinder.delivery`, base standard): implementation.
 *
 * The Plan child uses the core Plan mode unchanged. Child assignment decides
 * who gets a child created without assignee under a Wayfinder task.
 *
 *     # microvac.yml
 *     - id: wayfinder
 *       name: "@microvac/plugin-wayfinder"
 *       config:
 *         childAssignment: parent   # parent | none | perMode
 */
import z from "@deepseek-ai/schemastery";
import { MODES, childAssignee } from "./modes.js";

export const name = "@microvac/plugin-wayfinder";

export const inject = ["taskModes"];

const ASSIGNMENTS = /** @type {const} */ (["parent", "none", "perMode"]);

const ASSIGNMENT_HELP =
  "Who gets a child created without assignee under a Wayfinder task: the Wayfinder task's agent (parent), " +
  "nobody, so task routing assigns it (none), or a fixed agent per mode (perMode).";
const AGENTS_HELP = "perMode: agent id per mode id (wayfinder.grilling, wayfinder.research, planning, wayfinder.delivery).";

/** @type {z<Partial<WayfinderConfig>, WayfinderConfig>} */
export const Config = z.object({
  childAssignment: z.union(ASSIGNMENTS).default("parent").description(ASSIGNMENT_HELP),
  agents: z.dict(z.string()).default({}).description(AGENTS_HELP),
  companies: z
    .dict(z.object({ childAssignment: z.union(ASSIGNMENTS), agents: z.dict(z.string()) }))
    .default({})
    .description("Per-company override, keyed by company id."),
});

/**
 * @typedef {import("./modes.js").WayfinderConfig} WayfinderConfig
 * @typedef {{ taskModes: { register(definition: import("./modes.js").ModeDefinition): unknown } }} WayfinderContext
 */

/**
 * @param {WayfinderContext} ctx
 * @param {Partial<WayfinderConfig>} [config]
 */
export function apply(ctx, config = {}) {
  const settings = { childAssignment: config.childAssignment ?? "parent", agents: config.agents ?? {}, companies: config.companies ?? {} };
  for (const mode of MODES) {
    const hooks = mode.id === "wayfinder.map"
      ? { ...mode.hooks, childAssignee: (/** @type {import("./modes.js").Child} */ child) => childAssignee(child, settings) }
      : mode.hooks;
    ctx.taskModes.register({ ...mode, hooks });
  }
}
