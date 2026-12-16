// Watch plan template proposal cards (ADR 0037 "Templates", MON-1816): an
// agent cannot write a template directly (`templates.ts`'s own comment), so
// it proposes one through a `request_confirmation` card on its own task
// instead. The server applies nothing on propose; only a board user's
// `.../accept` call runs `createWatchPlanTemplate` / `updateWatchPlanTemplate`
// — the same CRUD the board's own routes use — so the actor that writes the
// row is always the accepting board user, never the proposing agent.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { issueThreadInteractions, issues, type Db } from "@paperclipai/db";
import {
  proposeWatchPlanTemplateRequestSchema,
  watchPlanTemplateProposalPayloadSchema,
  type ProposeWatchPlanTemplateRequest,
  type WatchPlanTemplate,
  type WatchPlanTemplateProposalPayload,
  type WatchPlanTemplateProposalResult,
} from "@paperclipai/shared";
import { conflict, forbidden, notFound } from "../../errors.js";
import { createWatchPlanTemplate, getWatchPlanTemplate, updateWatchPlanTemplate } from "./templates.js";

export interface WatchPlanTemplateProposalRow {
  id: string;
  companyId: string;
  issueId: string;
  kind: string;
  status: string;
  title: string | null;
  summary: string | null;
  createdByAgentId: string | null;
  resolvedByUserId: string | null;
  payload: unknown;
  result: unknown;
  createdAt: Date;
  resolvedAt: Date | null;
}

function summarize(input: ProposeWatchPlanTemplateRequest): { title: string; summary: string } {
  const verb = input.mode === "create" ? "Create" : "Update";
  const defaultNote = input.isDefault ? " · set as the project's default" : "";
  return {
    title: `${verb} watch plan template "${input.name}"`,
    summary: `${input.checks.length} check${input.checks.length === 1 ? "" : "s"}${defaultNote}`,
  };
}

/** The agent in the issue proposes a template (create) or a change to one (update). Nothing is written yet. */
export async function proposeWatchPlanTemplate(
  db: Db,
  issue: { id: string; companyId: string },
  actor: { agentId: string; runId: string | null },
  input: unknown,
): Promise<WatchPlanTemplateProposalRow> {
  const request = proposeWatchPlanTemplateRequestSchema.parse(input);
  const [issueRow] = await db
    .select({ companyId: issues.companyId, assigneeAgentId: issues.assigneeAgentId, status: issues.status })
    .from(issues)
    .where(and(eq(issues.id, issue.id), eq(issues.companyId, issue.companyId)));
  if (!issueRow) throw notFound("Issue not found");
  if (issueRow.assigneeAgentId !== actor.agentId) {
    throw forbidden("Only the issue's assignee agent can propose a watch plan template on it");
  }
  if (issueRow.status === "cancelled") {
    throw conflict("This task was cancelled", { code: "watch_plan_template_proposal_issue_cancelled" });
  }
  if (request.mode === "update") {
    // 404s if the template is missing or out of the project's scope.
    await getWatchPlanTemplate(db, { companyId: issue.companyId, projectId: request.projectId, templateId: request.templateId! });
  }
  const payload: WatchPlanTemplateProposalPayload = watchPlanTemplateProposalPayloadSchema.parse({
    version: 1,
    projectId: request.projectId,
    mode: request.mode,
    templateId: request.templateId,
    name: request.name,
    checks: request.checks,
    isDefault: request.isDefault,
    proposedByAgentId: actor.agentId,
  });
  const { title, summary } = summarize(request);
  const [row] = await db
    .insert(issueThreadInteractions)
    .values({
      companyId: issue.companyId,
      issueId: issue.id,
      kind: "request_confirmation",
      status: "pending",
      continuationPolicy: "none",
      requestedResolverPolicy: "human_only",
      effectiveResolverPolicy: "human_only",
      resolverPolicyProvenance: "explicit",
      effectiveResolverPolicySource: "requested",
      sourceRunId: actor.runId,
      title,
      summary,
      createdByAgentId: actor.agentId,
      idempotencyKey: `watch-plan-template-proposal:${issue.id}:${randomUUID()}`,
      // `request_confirmation`'s shared shape keeps `templateProposal` as the
      // single typed extension field this flow owns (see MON-1816); it is not
      // part of the shared `RequestConfirmationPayload` union, so the cast.
      payload: {
        version: 1,
        prompt: title,
        detailsMarkdown: summary,
        allowDeclineReason: true,
        templateProposal: payload,
      } as unknown as (typeof issueThreadInteractions.$inferInsert)["payload"],
    })
    .returning();
  return row! as unknown as WatchPlanTemplateProposalRow;
}

function readProposal(payload: unknown): WatchPlanTemplateProposalPayload {
  const envelope = (payload ?? {}) as Record<string, unknown>;
  const parsed = watchPlanTemplateProposalPayloadSchema.safeParse(envelope.templateProposal);
  if (!parsed.success) throw notFound("Watch plan template proposal not found");
  return parsed.data;
}

async function assertPendingProposal(db: Db, issue: { id: string; companyId: string }, interactionId: string) {
  const [row] = await db
    .select()
    .from(issueThreadInteractions)
    .where(and(
      eq(issueThreadInteractions.id, interactionId),
      eq(issueThreadInteractions.companyId, issue.companyId),
      eq(issueThreadInteractions.issueId, issue.id),
    ));
  if (!row || row.kind !== "request_confirmation") throw notFound("Watch plan template proposal not found");
  const proposal = readProposal(row.payload);
  if (row.status !== "pending") throw conflict("This proposal was already resolved", { code: "watch_plan_template_proposal_resolved" });
  return { row, proposal };
}

/** A board user accepts a pending proposal: the template is written now, by the board, through the same CRUD service the board's own routes call. */
export async function acceptWatchPlanTemplateProposal(
  db: Db,
  issue: { id: string; companyId: string },
  interactionId: string,
  actor: { userId: string },
): Promise<{ row: WatchPlanTemplateProposalRow; template: WatchPlanTemplate }> {
  const { proposal } = await assertPendingProposal(db, issue, interactionId);
  const template = proposal.mode === "create"
    ? await createWatchPlanTemplate(db, {
      companyId: issue.companyId, projectId: proposal.projectId,
      name: proposal.name, checks: proposal.checks, isDefault: proposal.isDefault,
    })
    : await updateWatchPlanTemplate(db, {
      companyId: issue.companyId, projectId: proposal.projectId, templateId: proposal.templateId!,
      name: proposal.name, checks: proposal.checks, isDefault: proposal.isDefault,
    });
  const resolvedAt = new Date();
  const result: WatchPlanTemplateProposalResult = {
    version: 1, status: "executed", templateId: template.id, updatedAt: resolvedAt.toISOString(),
  };
  const [row] = await db
    .update(issueThreadInteractions)
    .set({
      status: "accepted",
      resolvedByUserId: actor.userId,
      resolvedAt,
      updatedAt: resolvedAt,
      result: { version: 1, outcome: "accepted", templateProposal: result } as unknown as (typeof issueThreadInteractions.$inferInsert)["result"],
    })
    .where(and(eq(issueThreadInteractions.id, interactionId), eq(issueThreadInteractions.status, "pending")))
    .returning();
  if (!row) throw conflict("This proposal was already resolved", { code: "watch_plan_template_proposal_resolved" });
  return { row: row as unknown as WatchPlanTemplateProposalRow, template };
}

/** A board user declines a pending proposal: nothing is written. */
export async function declineWatchPlanTemplateProposal(
  db: Db,
  issue: { id: string; companyId: string },
  interactionId: string,
  actor: { userId: string },
  reason?: string | null,
): Promise<WatchPlanTemplateProposalRow> {
  await assertPendingProposal(db, issue, interactionId);
  const resolvedAt = new Date();
  const result: WatchPlanTemplateProposalResult = { version: 1, status: "declined", updatedAt: resolvedAt.toISOString() };
  const [row] = await db
    .update(issueThreadInteractions)
    .set({
      status: "rejected",
      resolvedByUserId: actor.userId,
      resolvedAt,
      updatedAt: resolvedAt,
      result: { version: 1, outcome: "rejected", reason: reason ?? null, templateProposal: result } as unknown as (typeof issueThreadInteractions.$inferInsert)["result"],
    })
    .where(and(eq(issueThreadInteractions.id, interactionId), eq(issueThreadInteractions.status, "pending")))
    .returning();
  if (!row) throw conflict("This proposal was already resolved", { code: "watch_plan_template_proposal_resolved" });
  return row as unknown as WatchPlanTemplateProposalRow;
}
