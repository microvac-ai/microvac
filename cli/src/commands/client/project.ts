import { Command } from "commander";
import type { Project } from "@paperclipai/shared";
import {
  createProjectSchema,
  pauseProjectSchema,
  projectReopenRequestSchema,
  snoozeProjectSchema,
  updateProjectSchema,
} from "@paperclipai/shared";
import {
  addCommonClientOptions,
  apiPath,
  formatInlineRecord,
  handleCommandError,
  printOutput,
  resolveCommandContext,
  type BaseClientOptions,
} from "./common.js";

interface ProjectPauseOptions extends BaseClientOptions {
  note?: string;
  stopActiveRuns?: boolean;
}

interface ProjectSnoozeOptions extends ProjectPauseOptions {
  until: string;
  resumeBehaviour?: string;
}

interface ProjectReopenRequestOptions extends BaseClientOptions {
  reason: string;
}

interface ProjectListOptions extends BaseClientOptions {
  companyId?: string;
}

interface ProjectCreateOptions extends BaseClientOptions {
  companyId?: string;
  name: string;
  description?: string;
  status?: string;
  goalId?: string;
  goalIds?: string;
  leadAgentId?: string;
  targetDate?: string;
  color?: string;
  envJson?: string;
  executionWorkspacePolicyJson?: string;
}

interface ProjectUpdateOptions extends BaseClientOptions {
  name?: string;
  description?: string;
  status?: string;
  goalId?: string;
  goalIds?: string;
  leadAgentId?: string;
  targetDate?: string;
  color?: string;
  envJson?: string;
  executionWorkspacePolicyJson?: string;
  archivedAt?: string;
}

interface ProjectDeleteOptions extends BaseClientOptions {
  yes?: boolean;
}

export function registerProjectCommands(program: Command): void {
  const project = program.command("project").description("Project operations");

  addCommonClientOptions(
    project
      .command("list")
      .description("List projects for a company")
      .option("-C, --company-id <id>", "Company ID")
      .action(async (opts: ProjectListOptions) => {
        try {
          const ctx = resolveCommandContext(opts, { requireCompany: true });
          const rows = (await ctx.api.get<Project[]>(apiPath`/api/companies/${ctx.companyId}/projects`)) ?? [];
          if (ctx.json) {
            printOutput(rows, { json: true });
            return;
          }
          if (rows.length === 0) {
            printOutput([], { json: false });
            return;
          }
          for (const row of rows) {
            console.log(formatInlineRecord({
              id: row.id,
              name: row.name,
              status: row.status,
              urlKey: row.urlKey,
              goalIds: row.goalIds?.join(",") ?? "",
              leadAgentId: row.leadAgentId,
            }));
          }
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("get")
      .description("Get one project by ID or shortname")
      .argument("<project>", "Project ID or shortname")
      .option("-C, --company-id <id>", "Company ID for shortname lookup")
      .action(async (projectRef: string, opts: ProjectListOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const query = ctx.companyId ? `?${new URLSearchParams({ companyId: ctx.companyId }).toString()}` : "";
          const row = await ctx.api.get<Project>(`${apiPath`/api/projects/${projectRef}`}${query}`);
          printOutput(row, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("create")
      .description("Create a project")
      .requiredOption("-C, --company-id <id>", "Company ID")
      .requiredOption("--name <name>", "Project name")
      .option("--description <text>", "Project description")
      .option("--status <status>", "Project status")
      .option("--goal-id <id>", "Deprecated single goal ID")
      .option("--goal-ids <csv>", "Comma-separated goal IDs")
      .option("--lead-agent-id <id>", "Lead agent ID")
      .option("--target-date <date>", "Target date")
      .option("--color <value>", "Project color")
      .option("--env-json <json>", "Project env binding JSON")
      .option("--execution-workspace-policy-json <json>", "Execution workspace policy JSON")
      .action(async (opts: ProjectCreateOptions) => {
        try {
          const ctx = resolveCommandContext(opts, { requireCompany: true });
          const payload = createProjectSchema.parse({
            name: opts.name,
            description: opts.description,
            status: opts.status,
            goalId: parseNullableString(opts.goalId),
            goalIds: parseCsv(opts.goalIds),
            leadAgentId: parseNullableString(opts.leadAgentId),
            targetDate: parseNullableString(opts.targetDate),
            color: parseNullableString(opts.color),
            env: parseOptionalJson(opts.envJson),
            executionWorkspacePolicy: parseOptionalJson(opts.executionWorkspacePolicyJson),
          });
          const created = await ctx.api.post<Project>(apiPath`/api/companies/${ctx.companyId}/projects`, payload);
          printOutput(created, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("update")
      .description("Update a project")
      .argument("<project>", "Project ID or shortname")
      .option("-C, --company-id <id>", "Company ID for shortname lookup")
      .option("--name <name>", "Project name")
      .option("--description <text|null>", "Project description")
      .option("--status <status>", "Project status")
      .option("--goal-id <id|null>", "Deprecated single goal ID")
      .option("--goal-ids <csv>", "Comma-separated goal IDs")
      .option("--lead-agent-id <id|null>", "Lead agent ID")
      .option("--target-date <date|null>", "Target date")
      .option("--color <value|null>", "Project color")
      .option("--env-json <json|null>", "Project env binding JSON")
      .option("--execution-workspace-policy-json <json|null>", "Execution workspace policy JSON")
      .option("--archived-at <iso8601|null>", "Archive timestamp or null")
      .action(async (projectRef: string, opts: ProjectUpdateOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const payload = updateProjectSchema.parse({
            name: opts.name,
            description: parseNullableString(opts.description),
            status: opts.status,
            goalId: parseNullableString(opts.goalId),
            goalIds: opts.goalIds === undefined ? undefined : parseCsv(opts.goalIds),
            leadAgentId: parseNullableString(opts.leadAgentId),
            targetDate: parseNullableString(opts.targetDate),
            color: parseNullableString(opts.color),
            env: parseOptionalJson(opts.envJson),
            executionWorkspacePolicy: parseOptionalJson(opts.executionWorkspacePolicyJson),
            archivedAt: parseNullableString(opts.archivedAt),
          });
          const query = ctx.companyId ? `?${new URLSearchParams({ companyId: ctx.companyId }).toString()}` : "";
          const updated = await ctx.api.patch<Project>(`${apiPath`/api/projects/${projectRef}`}${query}`, payload);
          printOutput(updated, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("pause")
      .description("Pause a project until someone resumes it (Microvac ADR 0030)")
      .argument("<projectId>", "Project ID")
      .option("--note <text>", "Why the project is paused")
      .option("--stop-active-runs", "Also cancel the project's runs in progress (by default they finish)")
      .action(async (projectId: string, opts: ProjectPauseOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const body = pauseProjectSchema.parse({ note: opts.note, stopActiveRuns: opts.stopActiveRuns === true });
          printOutput(await ctx.api.post(apiPath`/api/projects/${projectId}/pause`, body), { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("snooze")
      .description("Pause a project until a date, then apply the resume behaviour")
      .argument("<projectId>", "Project ID")
      .requiredOption("--until <date>", "Resume date (ISO 8601, e.g. 2027-06-01)")
      .option("--resume-behaviour <value>", "resume_notify | ask | resume_silent (default: the company setting)")
      .option("--note <text>", "Why the project is snoozed")
      .option("--stop-active-runs", "Also cancel the project's runs in progress")
      .action(async (projectId: string, opts: ProjectSnoozeOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const body = snoozeProjectSchema.parse({
            resumeAt: opts.until, resumeBehaviour: opts.resumeBehaviour, note: opts.note, stopActiveRuns: opts.stopActiveRuns === true,
          });
          printOutput(await ctx.api.post(apiPath`/api/projects/${projectId}/snooze`, body), { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("resume")
      .description("Resume a manually paused or snoozed project")
      .argument("<projectId>", "Project ID")
      .action(async (projectId: string, opts: BaseClientOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          printOutput(await ctx.api.post(apiPath`/api/projects/${projectId}/resume`, {}), { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("reopen-request")
      .description("Ask the board to resume a project a person paused; approving the card resumes it")
      .argument("<projectId>", "Project ID")
      .requiredOption("--reason <text>", "Why the project should resume")
      .action(async (projectId: string, opts: ProjectReopenRequestOptions) => {
        try {
          const ctx = resolveCommandContext(opts);
          const body = projectReopenRequestSchema.parse({ reason: opts.reason });
          printOutput(await ctx.api.post(apiPath`/api/projects/${projectId}/reopen-request`, body), { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );

  addCommonClientOptions(
    project
      .command("delete")
      .description("Delete a project")
      .argument("<project>", "Project ID or shortname")
      .option("-C, --company-id <id>", "Company ID for shortname lookup")
      .option("--yes", "Confirm deletion")
      .action(async (projectRef: string, opts: ProjectDeleteOptions) => {
        try {
          if (!opts.yes) throw new Error("Deletion requires --yes.");
          const ctx = resolveCommandContext(opts);
          const query = ctx.companyId ? `?${new URLSearchParams({ companyId: ctx.companyId }).toString()}` : "";
          const deleted = await ctx.api.delete<Project>(`${apiPath`/api/projects/${projectRef}`}${query}`);
          printOutput(deleted, { json: ctx.json });
        } catch (err) {
          handleCommandError(err);
        }
      }),
    { includeCompany: false },
  );
}

function parseCsv(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

function parseNullableString(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value.trim().toLowerCase() === "null" ? null : value;
}

function parseOptionalJson(value: string | undefined): unknown {
  if (value === undefined) return undefined;
  if (value.trim().toLowerCase() === "null") return null;
  try {
    return JSON.parse(value);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}
