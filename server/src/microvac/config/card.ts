import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agentWakeupRequests, heartbeatRuns, instanceUserRoles, issueThreadInteractions } from "@paperclipai/db";
import type { MicrovacConfigConfirmation, MicrovacConfigKey, MicrovacConfigOrigin } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { issueThreadInteractionService } from "../../services/index.js";
import type { ConfirmationAnswer, ConfirmationCard, ConfirmationCardPlace } from "./confirmations.js";

/**
 * The Microvac confirmation card (ADR 0014): a `request_confirmation`
 * interaction on the issue of the run that asked, resolvable by a human only.
 * The push notifications of issues awaiting a human already cover it. The
 * answer counts only when an instance admin gave it.
 */

export const CONFIRMATION_CARD_SYSTEM_ID = "microvac-config";

/** What the server knows about the run behind an agent request. */
export interface RunFacts {
  companyId: string;
  issueId: string | null;
  /** Who asked for the wake that started the run. */
  wokenBy: { type: string | null; id: string | null };
}

export interface RunSource {
  run(runId: string): Promise<RunFacts | null>;
  isInstanceAdmin(userId: string): Promise<boolean>;
}

export function databaseRunSource(db: Db): RunSource {
  return {
    async run(runId) {
      const [row] = await db
        .select({
          companyId: heartbeatRuns.companyId,
          issueId: heartbeatRuns.issueId,
          nativeIssueId: heartbeatRuns.nativeIssueId,
          contextSnapshot: heartbeatRuns.contextSnapshot,
          wokenByType: agentWakeupRequests.requestedByActorType,
          wokenById: agentWakeupRequests.requestedByActorId,
        })
        .from(heartbeatRuns)
        .leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, heartbeatRuns.wakeupRequestId))
        .where(eq(heartbeatRuns.id, runId));
      if (!row) return null;
      const snapshot = row.contextSnapshot ?? {};
      const fromSnapshot = [snapshot.issueId, snapshot.taskId].find((value) => typeof value === "string" && value.length > 0);
      return {
        companyId: row.companyId,
        issueId: row.nativeIssueId ?? row.issueId ?? (fromSnapshot as string | undefined) ?? null,
        wokenBy: { type: row.wokenByType ?? null, id: row.wokenById ?? null },
      };
    },
    async isInstanceAdmin(userId) {
      const [row] = await db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")));
      return Boolean(row);
    },
  };
}

/**
 * Origin of an agent request (ADR 0014): direct only when the run was woken
 * by an instance admin; a wake by an agent, a routine, the system or an
 * unknown source makes it delegated.
 */
export async function runOrigin(source: RunSource, runId: string | null | undefined): Promise<MicrovacConfigOrigin> {
  if (!runId) return "delegated";
  const facts = await source.run(runId);
  if (!facts || facts.wokenBy.type !== "user" || !facts.wokenBy.id) return "delegated";
  return (await source.isInstanceAdmin(facts.wokenBy.id)) ? "direct" : "delegated";
}

function describeValue(value: unknown): string {
  return `\`${JSON.stringify(value ?? null)}\``;
}

/** The text of the card. */
export function confirmationText(confirmation: MicrovacConfigConfirmation, key: MicrovacConfigKey) {
  const name = key.title ? `${key.title} (\`${key.key}\`)` : `\`${key.key}\``;
  const why =
    confirmation.reason === "risky"
      ? "This change is risky: Microvac applies it only after an instance admin accepts it."
      : "This request is delegated (it does not come straight from the instance admin): Microvac applies it only after an instance admin accepts it.";
  const lines = [
    why,
    "",
    `- Setting: ${name}`,
    `- Now: ${describeValue(confirmation.before)}`,
    `- After: ${describeValue(confirmation.value)}`,
  ];
  if (confirmation.undoOf) lines.push(`- Undoes change ${confirmation.undoOf}`);
  if (key.description) lines.push("", key.description);
  lines.push("", `The request expires on ${confirmation.expiresAt}.`);
  return {
    title: "Confirm a Microvac configuration change",
    prompt: `Change ${key.title ?? key.key} to ${describeValue(confirmation.value)}?`.slice(0, 1000),
    detailsMarkdown: lines.join("\n"),
  };
}

/** Shows the card of `confirmation` on an issue. */
export async function askOnIssue(
  db: Db,
  confirmation: MicrovacConfigConfirmation,
  key: MicrovacConfigKey,
  place: { companyId: string; issueId: string },
  continuationPolicy: "wake_assignee" | "none" = "wake_assignee",
): Promise<ConfirmationCardPlace> {
  const text = confirmationText(confirmation, key);
  const interaction = await issueThreadInteractionService(db).create(
    { id: place.issueId, companyId: place.companyId },
    {
      kind: "request_confirmation",
      idempotencyKey: `microvac-config:${confirmation.id}`,
      resolverPolicy: "human_only",
      continuationPolicy,
      title: text.title,
      payload: {
        version: 1,
        prompt: text.prompt,
        acceptLabel: "Apply",
        rejectLabel: "Refuse",
        allowDeclineReason: true,
        detailsMarkdown: text.detailsMarkdown,
        supersedeOnUserComment: false,
      },
    },
    { systemId: CONFIRMATION_CARD_SYSTEM_ID },
  );
  return { companyId: place.companyId, issueId: place.issueId, interactionId: interaction.id };
}

export function issueConfirmationCard(db: Db, source: RunSource = databaseRunSource(db)): ConfirmationCard {
  return {
    async ask(confirmation, key): Promise<ConfirmationCardPlace> {
      const runId = confirmation.actor.runId;
      const facts = runId ? await source.run(runId) : null;
      if (!facts?.issueId) {
        throw unprocessable("This change needs a human confirmation, and the request has no issue to ask on", {
          code: "config_confirmation_unavailable",
        });
      }
      return askOnIssue(db, confirmation, key, { companyId: facts.companyId, issueId: facts.issueId });
    },

    async answer(confirmation): Promise<ConfirmationAnswer> {
      if (!confirmation.interactionId) return { status: "rejected", userId: null, reason: "The card is missing" };
      const [row] = await db
        .select({
          status: issueThreadInteractions.status,
          resolvedByUserId: issueThreadInteractions.resolvedByUserId,
          result: issueThreadInteractions.result,
        })
        .from(issueThreadInteractions)
        .where(eq(issueThreadInteractions.id, confirmation.interactionId));
      if (!row) return { status: "rejected", userId: null, reason: "The card was removed" };
      if (row.status === "pending") return { status: "pending" };
      const userId = row.resolvedByUserId ?? null;
      if (row.status !== "accepted") {
        const reason = (row.result as { reason?: unknown } | null)?.reason;
        return { status: "rejected", userId, reason: typeof reason === "string" && reason ? reason : `The card was ${row.status}` };
      }
      if (!userId || !(await source.isInstanceAdmin(userId))) {
        return { status: "rejected", userId, reason: "Only an instance admin can accept a configuration change" };
      }
      return { status: "accepted", userId };
    },
  };
}
