/**
 * Shapes and pure helpers of the watch plan templates editor (MON-1817, ADR
 * 0037 "Templates"): per-project named, ordered check lists, consumed
 * through `GET/POST/PATCH/DELETE /api/projects/:projectId/watch-plan-templates`
 * (MON-1769, `server/src/routes/microvac-watch-plan-templates.ts`). Only the
 * board edits a template; the server already refuses an agent actor's write
 * (403 `watch_plan_template_board_only`).
 */

/** Kept in sync with `WATCH_PLAN_CHECK_TYPES` in `@paperclipai/shared`. */
export const CHECK_TYPES = [
  "pr_ci",
  "pr_merge",
  "workflow_on_sha",
  "npm_version",
  "http_content_match",
  "external_service",
] as const;
export type CheckType = (typeof CHECK_TYPES)[number];

/**
 * A check row in the editor: every field the six check types can need, held
 * as a string (form inputs) so a blank field reads as "unset" without a
 * parse step on every keystroke. `buildChecksPayload` converts a whole draft
 * list into the typed, numbered, trimmed shape the API expects.
 */
export interface CheckDraft {
  type: CheckType;
  maxAttempts: string;
  timeoutAt: string;
  workflowName: string;
  branch: string;
  appearTimeoutMs: string;
  completeTimeoutMs: string;
  intervalMs: string;
  package: string;
  distTag: string;
  tagPrefix: string;
  versionTimeoutMs: string;
  url: string;
  matchType: "literal" | "regex";
  matchPattern: string;
  matchHeader: string;
  matchNegate: boolean;
  serviceName: string;
  notes: string;
}

export function emptyCheckDraft(type: CheckType): CheckDraft {
  return {
    type,
    maxAttempts: "",
    timeoutAt: "",
    workflowName: "",
    branch: "",
    appearTimeoutMs: "",
    completeTimeoutMs: "",
    intervalMs: "",
    package: "",
    distTag: "",
    tagPrefix: "",
    versionTimeoutMs: "",
    url: "",
    matchType: "literal",
    matchPattern: "",
    matchHeader: "",
    matchNegate: false,
    serviceName: "",
    notes: "",
  };
}

/** The template's own check shape (`WatchPlanTemplateCheckSpec` in `@paperclipai/shared`), untyped here to avoid importing zod-inferred types into a UI-only package. */
export type CheckSpec = { type: CheckType; params: Record<string, unknown> };

function parseOptionalInt(value: string, field: string): number | undefined | { error: string } {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) return { error: `${field} must be a positive whole number` };
  return parsed;
}

/**
 * Converts one draft row into its typed check spec, or an error message when
 * a required field is blank or a number is invalid. Client-side help only:
 * the server validates authoritatively (`createWatchPlanTemplateRequestSchema`).
 */
export function checkDraftToSpec(draft: CheckDraft, index: number): CheckSpec | { error: string } {
  const at = `Check ${index + 1}`;
  switch (draft.type) {
    case "pr_ci": {
      const maxAttempts = parseOptionalInt(draft.maxAttempts, `${at}: max attempts`);
      if (typeof maxAttempts === "object") return maxAttempts;
      const params: Record<string, unknown> = {};
      if (maxAttempts !== undefined) params.maxAttempts = maxAttempts;
      if (draft.timeoutAt.trim()) params.timeoutAt = draft.timeoutAt.trim();
      return { type: "pr_ci", params };
    }
    case "pr_merge":
      return { type: "pr_merge", params: {} };
    case "workflow_on_sha": {
      if (!draft.workflowName.trim()) return { error: `${at}: workflow name is required` };
      if (!draft.branch.trim()) return { error: `${at}: branch is required` };
      const appearTimeoutMs = parseOptionalInt(draft.appearTimeoutMs, `${at}: appear timeout`);
      if (typeof appearTimeoutMs === "object") return appearTimeoutMs;
      const completeTimeoutMs = parseOptionalInt(draft.completeTimeoutMs, `${at}: complete timeout`);
      if (typeof completeTimeoutMs === "object") return completeTimeoutMs;
      const intervalMs = parseOptionalInt(draft.intervalMs, `${at}: interval`);
      if (typeof intervalMs === "object") return intervalMs;
      const params: Record<string, unknown> = { workflowName: draft.workflowName.trim(), branch: draft.branch.trim() };
      if (appearTimeoutMs !== undefined) params.appearTimeoutMs = appearTimeoutMs;
      if (completeTimeoutMs !== undefined) params.completeTimeoutMs = completeTimeoutMs;
      if (intervalMs !== undefined) params.intervalMs = intervalMs;
      return { type: "workflow_on_sha", params };
    }
    case "npm_version": {
      if (!draft.package.trim()) return { error: `${at}: package is required` };
      if (!draft.distTag.trim()) return { error: `${at}: dist tag is required` };
      const versionTimeoutMs = parseOptionalInt(draft.versionTimeoutMs, `${at}: version timeout`);
      if (typeof versionTimeoutMs === "object") return versionTimeoutMs;
      const intervalMs = parseOptionalInt(draft.intervalMs, `${at}: interval`);
      if (typeof intervalMs === "object") return intervalMs;
      const params: Record<string, unknown> = { package: draft.package.trim(), distTag: draft.distTag.trim() };
      if (draft.tagPrefix.trim()) params.tagPrefix = draft.tagPrefix.trim();
      if (versionTimeoutMs !== undefined) params.versionTimeoutMs = versionTimeoutMs;
      if (intervalMs !== undefined) params.intervalMs = intervalMs;
      return { type: "npm_version", params };
    }
    case "http_content_match": {
      if (!draft.url.trim()) return { error: `${at}: URL is required` };
      if (!draft.matchPattern.trim()) return { error: `${at}: match pattern is required` };
      const maxAttempts = parseOptionalInt(draft.maxAttempts, `${at}: max attempts`);
      if (typeof maxAttempts === "object") return maxAttempts;
      const match: Record<string, unknown> = { type: draft.matchType, pattern: draft.matchPattern.trim() };
      if (draft.matchHeader.trim()) match.header = draft.matchHeader.trim();
      if (draft.matchNegate) match.negate = true;
      const params: Record<string, unknown> = { url: draft.url.trim(), match };
      if (maxAttempts !== undefined) params.maxAttempts = maxAttempts;
      if (draft.timeoutAt.trim()) params.timeoutAt = draft.timeoutAt.trim();
      return { type: "http_content_match", params };
    }
    case "external_service": {
      if (!draft.serviceName.trim()) return { error: `${at}: service name is required` };
      const params: Record<string, unknown> = { serviceName: draft.serviceName.trim() };
      if (draft.notes.trim()) params.notes = draft.notes.trim();
      return { type: "external_service", params };
    }
  }
}

/** Loads an existing check spec (from the API) back into editable draft fields. */
export function specToCheckDraft(spec: CheckSpec): CheckDraft {
  const draft = emptyCheckDraft(spec.type);
  const params = spec.params ?? {};
  const str = (value: unknown) => (value === undefined || value === null ? "" : String(value));
  switch (spec.type) {
    case "pr_ci":
      return { ...draft, maxAttempts: str(params.maxAttempts), timeoutAt: str(params.timeoutAt) };
    case "pr_merge":
      return draft;
    case "workflow_on_sha":
      return {
        ...draft,
        workflowName: str(params.workflowName),
        branch: str(params.branch),
        appearTimeoutMs: str(params.appearTimeoutMs),
        completeTimeoutMs: str(params.completeTimeoutMs),
        intervalMs: str(params.intervalMs),
      };
    case "npm_version":
      return {
        ...draft,
        package: str(params.package),
        distTag: str(params.distTag),
        tagPrefix: str(params.tagPrefix),
        versionTimeoutMs: str(params.versionTimeoutMs),
        intervalMs: str(params.intervalMs),
      };
    case "http_content_match": {
      const match = (params.match as Record<string, unknown>) ?? {};
      return {
        ...draft,
        url: str(params.url),
        maxAttempts: str(params.maxAttempts),
        timeoutAt: str(params.timeoutAt),
        matchType: match.type === "regex" ? "regex" : "literal",
        matchPattern: str(match.pattern),
        matchHeader: str(match.header),
        matchNegate: match.negate === true,
      };
    }
    case "external_service":
      return { ...draft, serviceName: str(params.serviceName), notes: str(params.notes) };
  }
}

/** Converts a whole draft list, stopping at the first error. */
export function buildChecksPayload(drafts: CheckDraft[]): { checks: CheckSpec[] } | { error: string } {
  if (drafts.length === 0) return { error: "At least one check is required" };
  const checks: CheckSpec[] = [];
  for (const [index, draft] of drafts.entries()) {
    const result = checkDraftToSpec(draft, index);
    if ("error" in result) return result;
    checks.push(result);
  }
  return { checks };
}

/** Moves a check up (-1) or down (+1) in the ordered list; out-of-range is a no-op. */
export function moveCheck<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}

export function templatesPath(projectId: string) {
  return `/projects/${projectId}/watch-plan-templates`;
}

export function templatePath(projectId: string, templateId: string) {
  return `${templatesPath(projectId)}/${templateId}`;
}
