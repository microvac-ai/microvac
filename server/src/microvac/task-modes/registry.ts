import { Context, Service } from "@deepseek-ai/cordis";
import {
  isCoreTaskMode,
  rememberTaskModeBase,
  type TaskModeDescriptor,
  type TaskModeListing,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import type { TaskModeHooks } from "./hooks.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    taskModes: TaskModeRegistry;
  }
}

/** A mode a plugin registers. */
export interface TaskModeDefinition extends TaskModeDescriptor {
  /**
   * Whether the mode can be chosen for new tasks of a company (a plugin
   * enabled per company). Default: available everywhere while registered.
   */
  isAvailable?(companyId: string): boolean | Promise<boolean>;
  /** Hook points the mode fills; each unfilled one falls back to the base mode. */
  hooks?: TaskModeHooks;
}

/** The core modes offered for new tasks, in picker order. `skill_test` is internal and never listed. */
export const CORE_TASK_MODE_LISTINGS: readonly TaskModeListing[] = [
  { id: "standard", label: "Auto", baseMode: "standard", pluginName: null },
  { id: "planning", label: "Plan", baseMode: "planning", pluginName: null },
  { id: "ask", label: "Ask", baseMode: "ask", pluginName: null },
];

interface Registered {
  definition: TaskModeDefinition;
  pluginName: string;
}

let activeRegistry: TaskModeRegistry | null = null;

/**
 * Kernel service holding the plugin task modes (ADR 0018). A mode belongs to
 * the plugin that registered it and leaves the registry when that plugin
 * stops; its base mode stays known (`resolveBaseMode`) so existing tasks keep
 * behaving as their base mode.
 */
export class TaskModeRegistry extends Service {
  private readonly modes = new Map<string, Registered>();

  constructor(ctx: Context) {
    super(ctx, "taskModes");
    ctx.effect(() => {
      activeRegistry = this;
      return () => {
        if (activeRegistry === this) activeRegistry = null;
        this.modes.clear();
      };
    }, "microvac/task-modes");
  }

  /** Registers a mode for the calling plugin; returns a function that removes it. */
  register(definition: TaskModeDefinition): () => void {
    rememberTaskModeBase(definition.id, definition.baseMode);
    const pluginName = this.ctx.fiber?.name || "unknown";
    const entry: Registered = { definition, pluginName };
    const dispose = this.ctx.effect(() => {
      if (this.modes.has(definition.id)) throw new Error(`Task mode "${definition.id}" is already registered`);
      this.modes.set(definition.id, entry);
      return () => {
        if (this.modes.get(definition.id) === entry) this.modes.delete(definition.id);
      };
    }, `task-modes/${definition.id}`);
    return () => void dispose();
  }

  /** Whether some registered mode fills the hook. */
  hasHook(name: keyof TaskModeHooks): boolean {
    for (const { definition } of this.modes.values()) if (definition.hooks?.[name]) return true;
    return false;
  }

  get(id: string): TaskModeDefinition | null {
    return this.modes.get(id)?.definition ?? null;
  }

  /** Whether `id` is a registered plugin mode available to the company. */
  async isAvailable(companyId: string, id: string): Promise<boolean> {
    const entry = this.modes.get(id);
    if (!entry) return false;
    return entry.definition.isAvailable ? await entry.definition.isAvailable(companyId) : true;
  }

  /** Modes a new task of the company can take: the core ones, then the available plugin modes. */
  async list(companyId: string): Promise<TaskModeListing[]> {
    const plugin: TaskModeListing[] = [];
    for (const [id, { definition, pluginName }] of this.modes) {
      if (!(await this.isAvailable(companyId, id))) continue;
      plugin.push({
        id: definition.id,
        label: definition.label,
        baseMode: definition.baseMode,
        description: definition.description ?? null,
        skill: definition.skill ?? null,
        tab: definition.tab ?? null,
        translations: definition.translations ?? null,
        pluginName,
      });
    }
    return [...CORE_TASK_MODE_LISTINGS, ...plugin];
  }
}

/** The running registry, or null without a kernel (tests, scripts). */
export function activeTaskModeRegistry(): TaskModeRegistry | null {
  return activeRegistry;
}

/** The modes a new task of the company can take; the core ones without a kernel. */
export function listTaskModes(companyId: string): Promise<TaskModeListing[]> {
  return activeRegistry ? activeRegistry.list(companyId) : Promise.resolve([...CORE_TASK_MODE_LISTINGS]);
}

/** The definition of a registered plugin mode, or null. */
export function taskModeDefinition(workMode: string | null | undefined): TaskModeDefinition | null {
  if (!workMode || isCoreTaskMode(workMode)) return null;
  return activeRegistry?.get(workMode) ?? null;
}

/**
 * Hook point of issue creation and mode changes: a plugin mode must be
 * registered and available to the company, otherwise 422. Core modes always
 * pass (their own rules stay upstream's).
 */
export async function assertTaskModeAvailable(companyId: string, workMode: string | null | undefined): Promise<void> {
  if (workMode === null || workMode === undefined || isCoreTaskMode(workMode)) return;
  if (activeRegistry && (await activeRegistry.isAvailable(companyId, workMode))) return;
  throw unprocessable(`Task mode "${workMode}" is not available: its plugin is not active for this company`);
}

