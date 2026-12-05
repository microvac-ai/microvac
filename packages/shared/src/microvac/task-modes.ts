import { z } from "zod";
import { ISSUE_WORK_MODES, type IssueWorkMode } from "../constants.js";

/**
 * Task modes (ADR 0018, `docs/microvac/task-modes.md`). The core modes are
 * upstream's `workMode` values; plugins register more, namespaced as
 * `<plugin>.<mode>`. Every plugin mode inherits a base mode, and core checks
 * read the base mode through `resolveBaseMode`.
 */

/** A plugin mode id: `<namespace>.<name>`, lowercase. */
export type PluginTaskModeId = `${string}.${string}`;
/** The value of an issue's `workMode`: a core mode or a plugin mode. */
export type TaskModeId = IssueWorkMode | PluginTaskModeId;
/** The core modes a plugin mode may inherit from. */
export const BASE_TASK_MODES = ["standard", "ask", "planning"] as const;
export type BaseTaskMode = (typeof BASE_TASK_MODES)[number];

export const PLUGIN_TASK_MODE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9_-]{0,31}$/;

export function isCoreTaskMode(value: unknown): value is IssueWorkMode {
  return typeof value === "string" && (ISSUE_WORK_MODES as readonly string[]).includes(value);
}

export function isPluginTaskModeId(value: unknown): value is PluginTaskModeId {
  return typeof value === "string" && PLUGIN_TASK_MODE_ID_PATTERN.test(value);
}

/** A core mode or a well-formed plugin mode id. Whether the plugin mode is available is checked by the server. */
export const taskModeIdSchema = z.union([
  z.enum(ISSUE_WORK_MODES),
  z.string().regex(PLUGIN_TASK_MODE_ID_PATTERN, "Unknown task mode"),
]) as z.ZodType<TaskModeId>;

/** What a plugin declares about one of its modes. */
export interface TaskModeDescriptor {
  id: PluginTaskModeId;
  /** English label shown in the mode picker and the badge. */
  label: string;
  baseMode: BaseTaskMode;
  /** Short English description shown in the mode picker. */
  description?: string | null;
  /** Skill attached to every run of a task in this mode, whatever the agent. */
  skill?: string | null;
  /** A tab the task page shows on tasks in this mode; a client plugin fills it (`MICROVAC_TASK_MODE_TAB_SLOT`). */
  tab?: TaskModeTab | null;
  /** Text in other UI languages, by language code (`fr`); missing text stays English. */
  translations?: TaskModeTranslations | null;
}

/** A mode's text in one UI language. */
export interface TaskModeTranslation {
  label?: string;
  description?: string;
  tabLabel?: string;
}

/** A mode's text by UI language code. */
export type TaskModeTranslations = Record<string, TaskModeTranslation>;

/** The listing in the UI language: translated text where the mode has it, English otherwise. */
export function localizeTaskMode<T extends Pick<TaskModeListing, "label" | "description" | "tab" | "translations">>(mode: T, language: string): T {
  const text = mode.translations?.[language] ?? mode.translations?.[language.split("-")[0]!];
  if (!text) return mode;
  return {
    ...mode,
    label: text.label ?? mode.label,
    description: text.description ?? mode.description,
    tab: mode.tab ? { ...mode.tab, label: text.tabLabel ?? mode.tab.label } : mode.tab,
  };
}

/** The tab a mode adds to its tasks' page. */
export interface TaskModeTab {
  /** English tab label. */
  label: string;
}

/**
 * Slot of the task page's mode tab. The occupant receives
 * `{ context: TaskModeTabContext }` and renders only for its own modes.
 */
export const MICROVAC_TASK_MODE_TAB_SLOT = "microvac.task-mode-tab";

/** What the task page hands the mode tab's occupant. */
export interface TaskModeTabContext {
  companyId: string;
  issueId: string;
  identifier: string | null;
  workMode: string;
  /** Board path of a task, company prefix included. */
  taskHref(ref: string): string;
  /** Opens a task in the board (router navigation). */
  openTask(ref: string): void;
}

/** A mode as listed by the API: core modes included. */
export interface TaskModeListing {
  id: TaskModeId;
  label: string;
  baseMode: IssueWorkMode;
  description?: string | null;
  skill?: string | null;
  tab?: TaskModeTab | null;
  /** Text in other UI languages (`TaskModeDescriptor.translations`). */
  translations?: TaskModeTranslations | null;
  /** Name of the plugin that registered it; null for core modes. */
  pluginName: string | null;
}

// Shared on `globalThis`: the server and the adapter packages may load
// separate copies of this module and must see the same table.
const TABLE_KEY = Symbol.for("microvac.task-mode-bases");
type BaseTable = Map<string, BaseTaskMode>;
function table(): BaseTable {
  const holder = globalThis as typeof globalThis & { [TABLE_KEY]?: BaseTable };
  return (holder[TABLE_KEY] ??= new Map());
}

/**
 * Records the base mode of a plugin mode. The base is kept after the plugin
 * stops, so tasks of a disabled plugin keep behaving as their base mode for
 * the life of the process. The returned function is a no-op kept for symmetry
 * with registrations.
 */
export function rememberTaskModeBase(id: string, baseMode: BaseTaskMode): () => void {
  if (!isPluginTaskModeId(id)) throw new Error(`Task mode id "${id}" must look like "<plugin>.<mode>"`);
  if (!(BASE_TASK_MODES as readonly string[]).includes(baseMode)) {
    throw new Error(`Task mode "${id}" has base mode "${baseMode}"; use standard, ask or planning`);
  }
  table().set(id, baseMode);
  return () => {};
}

/**
 * The mode every core check reads. A plugin mode returns its base; a plugin
 * mode whose plugin never loaded in this process returns `standard`. Any other
 * value (core modes, null, values that are not plugin ids) is returned
 * unchanged, so upstream checks keep their exact meaning for them.
 */
export function resolveBaseMode(workMode: TaskModeId): IssueWorkMode;
export function resolveBaseMode<T extends string | null | undefined>(workMode: T): T | BaseTaskMode;
export function resolveBaseMode(workMode: string | null | undefined): string | null | undefined {
  if (!isPluginTaskModeId(workMode)) return workMode;
  return table().get(workMode) ?? "standard";
}

/** Clears the remembered bases. Tests only. */
export function forgetTaskModeBasesForTests(): void {
  table().clear();
}
