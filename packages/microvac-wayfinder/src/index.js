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
 * who gets a child created without assignee under a Wayfinder task. Model by
 * mode (ADR 0031) gives the tasks of a mode their run settings, whatever the
 * agent, unless the task already has some.
 *
 *     # microvac.yml
 *     - id: wayfinder
 *       name: "@microvac/plugin-wayfinder"
 *       config:
 *         childAssignment: parent   # parent | none | perMode
 *         modelByMode:              # default: Grilling and Wayfinder on Opus, high
 *           wayfinder.grilling: { model: claude-opus-5-5, effort: high, provider: anthropic }
 *           wayfinder.map: { model: claude-opus-5-5, effort: high, provider: anthropic }
 *         companies:
 *           <company id>:
 *             modelByMode: { wayfinder.map: null }   # per mode over the instance's; null: off
 */
import z from "@deepseek-ai/schemastery";
import { DEFAULT_MODEL_BY_MODE, MODES, childAssignee, modeRunSettings } from "./modes.js";

export const name = "@microvac/plugin-wayfinder";

export const inject = ["taskModes"];

const ASSIGNMENTS = /** @type {const} */ (["parent", "none", "perMode"]);

const ASSIGNMENT_HELP =
  "Who gets a child created without assignee under a Wayfinder task: the Wayfinder task's agent (parent), " +
  "nobody, so task routing assigns it (none), or a fixed agent per mode (perMode).";
const AGENTS_HELP = "perMode: agent id per mode id (wayfinder.grilling, wayfinder.research, planning, wayfinder.delivery).";
const MODEL_BY_MODE_HELP =
  "Run settings per mode id ({ model, effort, provider }) put on a task created in, or switched to, that mode, " +
  "unless the task already has run settings. A mode left out (or null) runs on its agent's model and task routing's choice.";

const RunSettings = z.object({
  model: z.string().required(),
  effort: z.string(),
  provider: z.string(),
});
const ModelByMode = z.dict(z.union([RunSettings, z.const(null)]));

/** @type {z<Partial<WayfinderConfig>, WayfinderConfig>} */
export const Config = z.object({
  childAssignment: z.union(ASSIGNMENTS).default("parent").description(ASSIGNMENT_HELP),
  agents: z.dict(z.string()).default({}).description(AGENTS_HELP),
  modelByMode: ModelByMode.default(DEFAULT_MODEL_BY_MODE).description(MODEL_BY_MODE_HELP),
  companies: z
    .dict(z.object({ childAssignment: z.union(ASSIGNMENTS), agents: z.dict(z.string()), modelByMode: ModelByMode }))
    .default({})
    .description("Per-company override, keyed by company id. Its modelByMode entries replace the instance's one mode at a time."),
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
  const settings = {
    childAssignment: config.childAssignment ?? "parent",
    agents: config.agents ?? {},
    modelByMode: config.modelByMode ?? DEFAULT_MODEL_BY_MODE,
    companies: config.companies ?? {},
  };
  for (const mode of MODES) {
    /** @type {import("./modes.js").ModeHooks} */
    const hooks = { ...mode.hooks, runSettings: (task) => modeRunSettings(task, settings) };
    if (mode.id === "wayfinder.map") hooks.childAssignee = (child) => childAssignee(child, settings);
    ctx.taskModes.register({ ...mode, hooks });
  }
}
