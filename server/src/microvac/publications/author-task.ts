import { and, desc, eq, isNull, notInArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issues, publications, publicationVerdicts } from "@paperclipai/db";
import { PUBLICATION_AUTHOR_TASK_ORIGIN_KIND } from "@paperclipai/shared";
import { queueCreatedIssueWakeup } from "../assignment-wake-hold.js";
import type { IssueAssignmentWakeupDeps } from "../../services/issue-assignment-wakeup.js";
import type { Publication } from "./port.js";

function readStringField(content: Record<string, unknown>, key: string): string | undefined {
  const value = content[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function lotKeyOf(content: Record<string, unknown>): string | undefined {
  return readStringField(content, "lotKey");
}

function sourceIssueIdOf(content: Record<string, unknown>): string | undefined {
  return readStringField(content, "sourceIssue");
}

/**
 * The author to relaunch for a publication (ADR 0042 "Waking the author",
 * MON-2098, acceptance criterion): its own creator agent, or — when that is
 * unknown, e.g. content created from the board — the assignee of the
 * Microvac issue named in `content.sourceIssue`. When neither resolves, the
 * caller leaves the task unassigned so task routing claims it; this never
 * throws for a missing or foreign source issue.
 */
export async function resolveEffectiveAuthor(
  db: Db,
  companyId: string,
  publication: Pick<Publication, "createdByAgentId" | "content">,
): Promise<string | null> {
  if (publication.createdByAgentId) return publication.createdByAgentId;
  const sourceIssueId = sourceIssueIdOf(publication.content);
  if (!sourceIssueId) return null;
  const [sourceIssue] = await db
    .select({ assigneeAgentId: issues.assigneeAgentId })
    .from(issues)
    .where(and(eq(issues.id, sourceIssueId), eq(issues.companyId, companyId)));
  return sourceIssue?.assigneeAgentId ?? null;
}

/** One (lot, author) group's origin id: at most one open task per pair (acceptance criterion). */
export function buildAuthorTaskOriginId(lotKey: string, authorAgentId: string | null): string {
  return `${lotKey}::${authorAgentId ?? "unassigned"}`;
}

export interface AuthorTaskItem {
  publicationId: string;
  type: string;
  /** "approve" when this content's next stage must now be produced; anything else (rework, reopen) means rework with its comment. */
  decision: "approve" | "rework" | "reopen";
  comment: string | null;
}

/**
 * Pure builder (ADR 0042 "Waking the author"): title and body listing, for
 * one lot, each content to rework with its comment and each approved
 * content whose next stage must now be produced. No I/O: `ensureAuthorTask`
 * decides whether this becomes a new issue or an update to the still-open
 * one.
 */
export function buildAuthorTaskContent(
  companyId: string,
  lotKey: string,
  items: AuthorTaskItem[],
): { title: string; description: string } {
  const toRework = items.filter((item) => item.decision !== "approve");
  const toProduce = items.filter((item) => item.decision === "approve");
  const lines: string[] = [
    `Des verdicts ont été rendus sur le lot \`${lotKey}\`.`,
    "",
    `Relis chaque contenu via GET /companies/${companyId}/publications/{id}, corrige son contenu via`,
    `PATCH /companies/${companyId}/publications/{id}/content, puis soumets-le de nouveau via`,
    `POST /companies/${companyId}/publications/{id}/start-validation pour le renvoyer en relecture.`,
    "",
  ];
  if (toRework.length > 0) {
    lines.push("À corriger :", "");
    for (const item of toRework) {
      lines.push(`- ${item.type} (${item.publicationId})${item.comment ? ` — ${item.comment}` : ""}`);
    }
    lines.push("");
  }
  if (toProduce.length > 0) {
    lines.push("Étape suivante à produire :", "");
    for (const item of toProduce) {
      lines.push(`- ${item.type} (${item.publicationId})`);
    }
  }
  return {
    title: `Publications : reprendre le lot ${lotKey}`,
    description: lines.join("\n").trim(),
  };
}

async function loadPendingItems(
  db: Db,
  companyId: string,
  lotKey: string,
  authorAgentId: string | null,
): Promise<AuthorTaskItem[]> {
  const candidates = await db
    .select()
    .from(publications)
    .where(and(eq(publications.companyId, companyId), eq(publications.status, "in_production")));
  const items: AuthorTaskItem[] = [];
  for (const row of candidates) {
    const content = (row.content ?? {}) as Record<string, unknown>;
    if (lotKeyOf(content) !== lotKey) continue;
    const effectiveAuthor = await resolveEffectiveAuthor(db, companyId, {
      createdByAgentId: row.createdByAgentId,
      content,
    });
    if (effectiveAuthor !== authorAgentId) continue;
    const [latestVerdict] = await db
      .select()
      .from(publicationVerdicts)
      .where(and(eq(publicationVerdicts.publicationId, row.id), eq(publicationVerdicts.companyId, companyId)))
      .orderBy(desc(publicationVerdicts.createdAt))
      .limit(1);
    // Defensive: a reject never leaves a publication in_production, so this
    // should never happen; skip rather than wake the author for nothing.
    if (!latestVerdict || latestVerdict.decision === "reject") continue;
    items.push({
      publicationId: row.id,
      type: row.type,
      decision: latestVerdict.decision,
      comment: latestVerdict.comment,
    });
  }
  return items;
}

/**
 * Dependency the caller must supply to actually wake the author (MON-2098 /
 * MON-2099 review): the same `heartbeat` the rest of the codebase threads
 * through `queueCreatedIssueWakeup`/`queueIssueAssignmentWakeup`.
 */
export interface PublicationAuthorTaskWakeDeps {
  heartbeat: IssueAssignmentWakeupDeps;
}

/**
 * Wakes the author once their task has just been created (MON-2099 review
 * finding: writing `issues` rows alone never queues a real agent run — only
 * the generic assigned-work sweep, a crash backstop, would eventually
 * reclaim it). Never called for an update to an already-open task:
 * `ensureAuthorTask` folds every verdict on the same still-open task into
 * one row, so this fires exactly once per materialized task regardless of
 * how many verdicts in the same lot land while it is open (acceptance
 * criterion: no extra wake beyond the one task created). A null
 * `authorAgentId` (left unassigned for routing) is a safe no-op —
 * `queueCreatedIssueWakeup` short-circuits on no assignee, and task
 * routing's own wakeup fires once it assigns someone.
 */
export function wakeAuthorTaskAssignee(
  deps: PublicationAuthorTaskWakeDeps | undefined,
  companyId: string,
  issueId: string,
  authorAgentId: string | null,
): void {
  if (!deps) return;
  queueCreatedIssueWakeup({
    heartbeat: deps.heartbeat,
    issue: { id: issueId, assigneeAgentId: authorAgentId, status: "todo", companyId },
    reason: "publication_author_task_created",
    mutation: "create",
    contextSource: "publications.author-task",
  });
}

export interface EnsureAuthorTaskResult {
  issueId: string;
  /** False for an update that folded a new verdict into the still-open task: no extra wake is due for it. */
  created: boolean;
}

/**
 * Upserts the one open task for (companyId, lotKey, author) (ADR 0042
 * "Waking the author", MON-2098 acceptance criteria): creates it the first
 * time a verdict in this lot needs the author's attention, and from then on
 * refreshes its description in place — a second batch send on the same lot
 * completes the still-open task instead of opening another one. Every call
 * recomputes the full current list from durable state (`publications` in
 * `in_production` for this lot/author, each joined with its latest verdict)
 * rather than trusting an event, so this single function is both:
 * - the write path called inside a verdict's own db transaction
 *   (server/src/microvac/publications/port.ts `recordVerdict`), satisfying
 *   "a verdict is never lost: the task is created in the transaction of the
 *   verdicts" (ADR 0042), and
 * - the crash-recovery scan's catch-up check (author-task-scan.ts), so a
 *   server stop between a verdict and its task is always caught up without
 *   ever creating a duplicate (enforced by
 *   `issues_active_publication_author_task_uq`).
 *
 * A content whose latest verdict is approve-with-no-next-stage, or whose
 * latest verdict is a reject, is never `in_production` and so never reaches
 * this function's item list (acceptance criterion: no task for a refusal or
 * a no-next-step approval).
 *
 * Returns the issue id and whether it was just created (the caller wakes
 * the author only then — see `wakeAuthorTaskAssignee`), or null if nothing
 * in this lot/author needs a task right now (every item already
 * resubmitted, or none ever did).
 */
export async function ensureAuthorTask(
  db: Db,
  companyId: string,
  lotKey: string,
  authorAgentId: string | null,
): Promise<EnsureAuthorTaskResult | null> {
  const items = await loadPendingItems(db, companyId, lotKey, authorAgentId);
  if (items.length === 0) return null;

  const { title, description } = buildAuthorTaskContent(companyId, lotKey, items);
  const originId = buildAuthorTaskOriginId(lotKey, authorAgentId);
  const activeMatch = and(
    eq(issues.companyId, companyId),
    eq(issues.originKind, PUBLICATION_AUTHOR_TASK_ORIGIN_KIND),
    eq(issues.originId, originId),
    isNull(issues.hiddenAt),
    notInArray(issues.status, ["done", "cancelled"]),
  );

  const [existing] = await db.select({ id: issues.id }).from(issues).where(activeMatch);
  if (existing) {
    await db.update(issues).set({ description, updatedAt: new Date() }).where(eq(issues.id, existing.id));
    return { issueId: existing.id, created: false };
  }

  const [inserted] = await db
    .insert(issues)
    .values({
      companyId,
      title,
      description,
      status: "todo",
      assigneeAgentId: authorAgentId,
      originKind: PUBLICATION_AUTHOR_TASK_ORIGIN_KIND,
      originId,
    })
    .onConflictDoNothing()
    .returning({ id: issues.id });
  if (inserted) return { issueId: inserted.id, created: true };

  // Race: another transaction (the periodic scan, or a concurrent verdict on
  // the same lot) created this lot/author's task between our SELECT and our
  // INSERT. Fold our up-to-date description into it instead of duplicating,
  // and report it as an update: the other transaction's own insert already
  // wakes the author once.
  const [raced] = await db.select({ id: issues.id }).from(issues).where(activeMatch);
  if (!raced) {
    throw new Error(`publications: failed to create or find the author task for lot "${lotKey}"`);
  }
  await db.update(issues).set({ description, updatedAt: new Date() }).where(eq(issues.id, raced.id));
  return { issueId: raced.id, created: false };
}

/**
 * Every (companyId, lotKey, authorAgentId) group that currently has at
 * least one publication `in_production` — the candidate set the
 * crash-recovery scan re-checks with `ensureAuthorTask`
 * (author-task-scan.ts). Company-scoped when `companyId` is given, or
 * cross-company for the periodic scan, mirroring `listDue`/`listAllDue`
 * in port.ts: the same `in_production` read stays the single source of
 * truth either way.
 */
export async function listPendingAuthorTaskGroups(
  db: Db,
  companyId?: string,
): Promise<Array<{ companyId: string; lotKey: string; authorAgentId: string | null }>> {
  const candidates = await db
    .select()
    .from(publications)
    .where(
      companyId
        ? and(eq(publications.companyId, companyId), eq(publications.status, "in_production"))
        : eq(publications.status, "in_production"),
    );
  const seen = new Map<string, { companyId: string; lotKey: string; authorAgentId: string | null }>();
  for (const row of candidates) {
    const content = (row.content ?? {}) as Record<string, unknown>;
    const lotKey = lotKeyOf(content);
    if (!lotKey) continue;
    const authorAgentId = await resolveEffectiveAuthor(db, row.companyId, {
      createdByAgentId: row.createdByAgentId,
      content,
    });
    const key = `${row.companyId}::${buildAuthorTaskOriginId(lotKey, authorAgentId)}`;
    if (!seen.has(key)) seen.set(key, { companyId: row.companyId, lotKey, authorAgentId });
  }
  return [...seen.values()];
}
