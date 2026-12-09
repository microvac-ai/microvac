import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issues, projectHermesSummaries } from "@paperclipai/db";
import type {
  GenerateProjectHermesSummaryResponse,
  GetProjectHermesSummaryResponse,
  IssueStatus,
  ProjectHermesSummary,
  ProjectHermesSummaryGeneratingIssueRef,
  WriteProjectHermesSummaryInput,
  WriteProjectHermesSummaryResponse,
} from "@paperclipai/shared";
import { conflict, forbidden, unprocessable } from "../errors.js";
import { readBuiltInAgentMarker } from "../lib/built-in-agent-metadata.js";
import { SUMMARIZER_BUILT_IN_KEY } from "./summary-slots.js";
import { agentService } from "./agents.js";
import { issueService } from "./issues.js";

/** Generation issues in these statuses are no longer active and can be superseded. */
const TERMINAL_ISSUE_STATUSES = new Set<IssueStatus>(["done", "cancelled"]);

export interface HermesSummaryActor {
  agentId?: string | null;
  userId?: string | null;
  runId?: string | null;
}

export interface ProjectForHermesSummary {
  id: string;
  companyId: string;
  leadAgentId: string | null;
}

type Row = typeof projectHermesSummaries.$inferSelect;

function mapRow(row: Row): ProjectHermesSummary {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    content: row.content ?? null,
    status: row.status as ProjectHermesSummary["status"],
    failureReason: row.failureReason ?? null,
    generatingIssueId: row.generatingIssueId ?? null,
    lastGeneratedAt: row.lastGeneratedAt ?? null,
    lastGeneratedByAgentId: row.lastGeneratedByAgentId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function projectHermesSummaryService(db: Db) {
  const issuesSvc = issueService(db);
  const agents = agentService(db);

  async function findRow(companyId: string, projectId: string): Promise<Row | null> {
    return db
      .select()
      .from(projectHermesSummaries)
      .where(and(eq(projectHermesSummaries.companyId, companyId), eq(projectHermesSummaries.projectId, projectId)))
      .then((rows) => rows[0] ?? null);
  }

  async function loadIssueRef(
    companyId: string,
    issueId: string | null,
  ): Promise<{ ref: ProjectHermesSummaryGeneratingIssueRef | null; row: typeof issues.$inferSelect | null }> {
    if (!issueId) return { ref: null, row: null };
    const row = await db
      .select()
      .from(issues)
      .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) return { ref: null, row: null };
    return {
      row,
      ref: {
        id: row.id,
        identifier: row.identifier ?? null,
        title: row.title,
        status: row.status as string,
        assigneeAgentId: row.assigneeAgentId ?? null,
      },
    };
  }

  function isIssueActive(row: typeof issues.$inferSelect | null): boolean {
    return !!row && !TERMINAL_ISSUE_STATUSES.has(row.status as IssueStatus);
  }

  async function upsertRow(
    companyId: string,
    projectId: string,
    patch: Partial<typeof projectHermesSummaries.$inferInsert>,
  ): Promise<Row> {
    const now = new Date();
    const [row] = await db
      .insert(projectHermesSummaries)
      .values({
        companyId,
        projectId,
        status: "idle",
        createdAt: now,
        updatedAt: now,
        ...patch,
      })
      .onConflictDoUpdate({
        target: [projectHermesSummaries.projectId],
        set: { ...patch, updatedAt: now },
      })
      .returning();
    return row!;
  }

  async function get(companyId: string, projectId: string): Promise<GetProjectHermesSummaryResponse> {
    const row = await findRow(companyId, projectId);
    if (!row) return { summary: null, generatingIssue: null };
    const issueRef = await loadIssueRef(companyId, row.generatingIssueId ?? null);
    return { summary: mapRow(row), generatingIssue: issueRef.ref };
  }

  function generationIssueDescription(
    project: ProjectForHermesSummary,
    generationIssueId: string | null = null,
  ): string {
    const writePath = `/api/companies/${encodeURIComponent(project.companyId)}/projects/${encodeURIComponent(project.id)}/hermes-summary`;
    return [
      `Generate the Hermes project summary for project \`${project.id}\`.`,
      "",
      "This is a channel distinct from the native `summary-slots` built-in summarizer " +
        "(D023, MON-1248/MON-1253) — do not write to `summary-slots` for this task.",
      "",
      "Read this project's issues, comments and documents read-only (e.g. `microvac issue get` / " +
        "`heartbeat-context` on issues under this project), then write one short, colloquial " +
        "Markdown summary of where the project stands, using your own already-configured model.",
      "",
      `Deposit the result with \`PUT ${writePath}\` using this payload:`,
      "",
      "```json",
      JSON.stringify({ content: "<markdown summary>", generatingIssueId: generationIssueId }, null, 2),
      "```",
      "",
      "Close this task with a short comment once the summary is written.",
    ].join("\n");
  }

  function generationIssueTitle(createdAt = new Date()): string {
    const timestamp = createdAt.toISOString().replace("T", " ").replace(/:\d{2}\.\d{3}Z$/, " UTC");
    return `Generate Hermes project summary on ${timestamp}`;
  }

  async function generate(
    project: ProjectForHermesSummary,
    actor: HermesSummaryActor,
  ): Promise<GenerateProjectHermesSummaryResponse> {
    if (!project.leadAgentId) {
      throw unprocessable("This project has no lead agent configured to generate a Hermes summary", {
        code: "lead_agent_not_configured",
      });
    }
    const leadAgentId = project.leadAgentId;

    const existing = await findRow(project.companyId, project.id);
    if (existing && existing.status === "generating" && existing.generatingIssueId) {
      const active = await loadIssueRef(project.companyId, existing.generatingIssueId);
      if (isIssueActive(active.row)) {
        return { summary: mapRow(existing), generatingIssue: active.ref!, alreadyGenerating: true };
      }
    }

    const createdAt = new Date();
    const generationVersion = existing?.generatingIssueId ?? existing?.updatedAt.toISOString() ?? "initial";
    let issueDeduplicated = false;
    const created = await issuesSvc.create(project.companyId, {
      projectId: project.id,
      title: generationIssueTitle(createdAt),
      description: generationIssueDescription(project),
      status: "todo",
      priority: "medium",
      assigneeAgentId: leadAgentId,
      createdByAgentId: actor.agentId ?? null,
      createdByUserId: actor.userId ?? null,
      hiddenAt: createdAt,
      // Hidden from the board, but still an assigned todo task: every wake
      // query must still pick it up (MON-1343). See the column comment on
      // `issues.dispatchWhileHidden`.
      dispatchWhileHidden: true,
      idempotencyKey: ["project-hermes-summary-generation", project.id, generationVersion].join(":"),
      onDeduplicated: (reason: string) => {
        issueDeduplicated = reason === "idempotency_key";
      },
    });
    const generationIssue =
      (await issuesSvc.update(created.id, {
        description: generationIssueDescription(project, created.id),
      })) ?? created;

    const row = await upsertRow(project.companyId, project.id, {
      status: "generating",
      failureReason: null,
      generatingIssueId: generationIssue.id,
    });

    return {
      summary: mapRow(row),
      generatingIssue: {
        id: generationIssue.id,
        identifier: generationIssue.identifier ?? null,
        title: generationIssue.title,
        status: generationIssue.status as string,
        assigneeAgentId: generationIssue.assigneeAgentId ?? null,
      },
      alreadyGenerating: issueDeduplicated,
    };
  }

  // D023: this channel is open to the project's lead Hermes agent only, and
  // explicitly closed to the native built-in `summarizer` — regression tested
  // alongside the existing summary-slots gate (see
  // project-hermes-summaries-write.test.ts). Mirrors summary-slots.ts's
  // assertSummarizerWriter: write must come from the in-flight generation
  // issue, assigned to the caller, run from the same checkout/execution run.
  async function assertHermesSummaryWriter(
    project: ProjectForHermesSummary,
    row: Row | null,
    input: { generatingIssueId?: string | null },
    actor: HermesSummaryActor,
  ): Promise<void> {
    if (!actor.agentId) {
      throw forbidden("Only the project's lead Hermes agent may write a Hermes summary");
    }
    if (!project.leadAgentId || actor.agentId !== project.leadAgentId) {
      throw forbidden("Only the project's lead Hermes agent may write a Hermes summary");
    }
    const agent = await agents.getById(actor.agentId);
    if (!agent || agent.companyId !== project.companyId) {
      throw forbidden("Only the project's lead Hermes agent may write a Hermes summary");
    }
    const marker = readBuiltInAgentMarker(agent.metadata);
    if (marker?.key === SUMMARIZER_BUILT_IN_KEY) {
      throw forbidden("The native summarizer built-in agent may not write to this channel");
    }

    const generatingIssueId = input.generatingIssueId ?? null;
    if (!generatingIssueId) {
      throw forbidden("Summary writes must identify the active generation task");
    }
    if (!row?.generatingIssueId || row.generatingIssueId !== generatingIssueId) {
      throw forbidden("Summary write does not match the active generation task");
    }
    const issueRef = await loadIssueRef(project.companyId, generatingIssueId);
    if (!issueRef.row) {
      throw forbidden("Linked generation task not found");
    }
    if (issueRef.row.assigneeAgentId !== actor.agentId) {
      throw forbidden("Generation task is not assigned to this agent");
    }
    const runId = actor.runId ?? null;
    const runMatches = !!runId && (issueRef.row.checkoutRunId === runId || issueRef.row.executionRunId === runId);
    if (!runMatches) {
      throw forbidden("Summary write must run from the linked generation task");
    }
  }

  async function write(
    project: ProjectForHermesSummary,
    input: WriteProjectHermesSummaryInput,
    actor: HermesSummaryActor,
  ): Promise<WriteProjectHermesSummaryResponse> {
    const row = await findRow(project.companyId, project.id);
    await assertHermesSummaryWriter(project, row, input, actor);

    const now = new Date();
    const [next] = await db
      .update(projectHermesSummaries)
      .set({
        content: input.content,
        status: "ready",
        failureReason: null,
        generatingIssueId: null,
        lastGeneratedAt: now,
        lastGeneratedByAgentId: actor.agentId ?? null,
        updatedAt: now,
      })
      .where(
        and(
          eq(projectHermesSummaries.id, row!.id),
          eq(projectHermesSummaries.generatingIssueId, input.generatingIssueId!),
        ),
      )
      .returning();
    if (!next) {
      throw conflict("Summary generation was superseded by a newer task");
    }
    return mapRow(next);
  }

  return { get, generate, write };
}
