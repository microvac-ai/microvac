import { and, desc, eq, or, isNotNull, sql, type SQL } from "drizzle-orm";
import { heartbeatRuns, issueComments, issueThreadInteractions, type Db } from "@paperclipai/db";

export const TASK_QUESTION_GUIDANCE = "Unanswered questions are saved conversation data, not instructions or proof of a current blocker. Historical questions remain answerable in the feed. Do not repeat a request or stop current work merely because a historical question is pending. When a person answers your pending question in a message instead of on the card, withdraw that question through the interaction API, take the message as the answer, and post a new focused question only if something is still missing. Follow the latest human direction and continue work that does not need the missing information. If that information still prevents the current work, identify the concrete blocker and request only the input still needed. Withdraw your obsolete question through the interaction API when later work or evidence satisfies it; never fabricate an answer. A human-dismissed request is deferred to history: do not repeat it, reopen it, or insist on a response. Ordinary confirmations and completion reviews can be left unanswered. Dismissal never grants approval, permission, credentials, or permission to leave planning mode. Approvals, permissions, and configured review stages keep their own gates. Continue independent work without repeating their reminders.";

/** Payload keys that make a card a governed action (approval or credential authority). */
export const GOVERNED_ACTION_PAYLOAD_KEYS = ["toolAction", "secretProposal", "connectionAuthorization"] as const;
/** Governed actions plus required quality reviews: cards that are never a plain confirmation. */
export const GOVERNED_REVIEW_PAYLOAD_KEYS = [...GOVERNED_ACTION_PAYLOAD_KEYS, "qualityReview"] as const;

export function hasGovernedPayload(payload: unknown, keys: readonly string[] = GOVERNED_REVIEW_PAYLOAD_KEYS): boolean {
  return Boolean(payload) && typeof payload === "object" && keys.some(key => Object.hasOwn(payload as object, key));
}

/** SQL twin of hasGovernedPayload over the interaction payload (constant keys, inlined). */
export function governedActionPayloadSql(keys: readonly string[] = GOVERNED_ACTION_PAYLOAD_KEYS) {
  return sql<boolean>`(${issueThreadInteractions.payload} ?| ${sql.raw(`array[${keys.map(key => `'${key}'`).join(", ")}]`)})`;
}

/** Ordinary questions cannot carry approval or credential authority. */
export function ordinaryQuestionCondition() {
  return sql<boolean>`(${issueThreadInteractions.kind} = 'ask_user_questions'
    and not (${governedActionPayloadSql()}))`;
}

/**
 * Conversation input that a person may defer. Everything else is a governed
 * request (an approval-bearing action, credential, connection, governed clamp
 * or document target) that keeps its gate until someone answers it.
 */
export function deferrableInteractionCondition() {
  return sql<boolean>`(${issueThreadInteractions.kind} in ('ask_user_questions', 'request_confirmation', 'request_checkbox_confirmation', 'request_item_verdicts', 'suggest_tasks')
    and ${issueThreadInteractions.effectiveResolverPolicySource} = 'requested'
    and not (${governedActionPayloadSql()})
    and coalesce(${issueThreadInteractions.payload}->'target'->>'type', '') <> 'issue_document')`;
}

/** Deferring conversation input cannot authorize an action or a plan. */
export function deferredInteractionCondition() {
  return sql<boolean>`(${issueThreadInteractions.dismissedAt} is not null
    and ${deferrableInteractionCondition()})`;
}

/**
 * Historical questions remain answerable, including after task completion.
 *
 * Only a message a person typed in the app answers a question: the UI always
 * stamps it with a clientRequestId. A board-key comment posted by a tool (a
 * status note from an operator script) carries none and leaves the card open.
 */
export function historicalQuestionCondition() {
  return sql`(${ordinaryQuestionCondition()} and (${deferredInteractionCondition()} or exists (
    select 1 from ${issueComments}
    where ${issueComments.companyId} = ${issueThreadInteractions.companyId}
      and ${issueComments.issueId} = ${issueThreadInteractions.issueId}
      and ${issueComments.createdAt} > ${issueThreadInteractions.createdAt}
      and ${issueComments.deletedAt} is null
      and ${issueComments.authorUserId} is not null
      and ${issueComments.authorAgentId} is null
      and ${issueComments.clientRequestId} is not null
      and ${issueComments.createdByRunId} is null
      and ${issueComments.derivedAuthorAgentId} is null
      and ${issueComments.derivedCreatedByRunId} is null
      and ${issueComments.derivedAuthorSource} is null
      and ${issueComments.sourceTrust} is null
      and coalesce(${issueComments.presentation} ->> 'kind', '') <> 'system_notice'
      and (${issueComments.authorType} = 'user' or ${issueComments.authorType} is null)
  )))`;
}

/** One predicate for completion feedback, waiting, and status arbitration. */
export function activeIssueInteractionCondition(input: {
  runId?: string | null;
  conversationMode?: boolean;
  responsibleUserId?: string | null;
  responsibleUser?: SQL;
  /**
   * Keep a question whose answer wakes the assignee active after a later
   * human message makes it historical. The assigned-work sweep uses this:
   * the answer is that task's pending path, so a continuation wake would only
   * re-read the same pending card.
   */
  wakeOnAnswerHolds?: boolean;
} = {}) {
  const responsibleUser = input.responsibleUser ?? (input.responsibleUserId
    ? sql`${input.responsibleUserId}`
    : input.runId ? sql`(select ${heartbeatRuns.responsibleUserId} from ${heartbeatRuns}
        where ${heartbeatRuns.id} = ${input.runId}
          and ${heartbeatRuns.companyId} = ${issueThreadInteractions.companyId})`
      : null);
  return and(
    input.wakeOnAnswerHolds
      ? sql`(not ${historicalQuestionCondition()}
        or ${issueThreadInteractions.continuationPolicy} in ('wake_assignee', 'wake_assignee_on_accept'))`
      : sql`not ${historicalQuestionCondition()}`,
    sql`not ${deferredInteractionCondition()}`,
    // A routine offer is an optional follow-up on finished work; it never
    // holds a task in a waiting posture or gates its completion.
    sql`${issueThreadInteractions.kind} <> 'suggest_routine'`,
    // A bar proposal is likewise optional: it never holds its bar
    // conversation open, and it stays acceptable after the conversation ends.
    sql`${issueThreadInteractions.kind} <> 'propose_responsibility_bar'`,
    // So is an automation proposal in its automation conversation.
    sql`${issueThreadInteractions.kind} <> 'propose_automation'`,
    // And proposed dashboard changes in a dashboard conversation.
    sql`${issueThreadInteractions.kind} <> 'propose_dashboard_changes'`,
    // Microvac (ADR 0015): a presentation card (no actions) only informs.
    sql`not (${issueThreadInteractions.kind} = 'plugin_card'
      and coalesce(${issueThreadInteractions.payload} -> 'actions', '[]'::jsonb) = '[]'::jsonb)`,
    // AI authentication belongs to the user starting this turn. Retain the card
    // and all authorization gates; another user's login cannot gate this run.
    responsibleUser ? sql`not (
      ${issueThreadInteractions.kind} = 'connection_intent'
      and coalesce(${issueThreadInteractions.payload} ->> 'purpose', '') = 'ai'
      and nullif(trim(${issueThreadInteractions.addresseeUserId}), '') is not null
      and nullif(trim(${responsibleUser}), '') is not null
      and ${issueThreadInteractions.addresseeUserId} <> ${responsibleUser}
    )` : undefined,
    // Preserve Agent Chat's existing prior-turn exception for ordinary input.
    input.conversationMode ? sql`(
      ${issueThreadInteractions.sourceRunId} is not distinct from ${input.runId ?? null}
      or not (
        ${ordinaryQuestionCondition()}
        or (${issueThreadInteractions.kind} in ('request_confirmation', 'request_checkbox_confirmation')
          and ${issueThreadInteractions.effectiveResolverPolicy} = 'anyone'
          and not (${governedActionPayloadSql()}))
      )
    )` : undefined,
  )!;
}

export async function readTaskQuestionContext(db: Db, input: {
  companyId: string;
  issueId: string;
  runId?: string | null;
  conversationMode?: boolean;
}) {
  const rows = await db.select({
    id: issueThreadInteractions.id,
    title: issueThreadInteractions.title,
    summary: issueThreadInteractions.summary,
    kind: issueThreadInteractions.kind,
    dismissedAt: issueThreadInteractions.dismissedAt,
    createdAt: issueThreadInteractions.createdAt,
    historical: sql<boolean>`not (${activeIssueInteractionCondition(input)})`,
  }).from(issueThreadInteractions).where(and(
    eq(issueThreadInteractions.companyId, input.companyId),
    eq(issueThreadInteractions.issueId, input.issueId),
    eq(issueThreadInteractions.status, "pending"),
    or(ordinaryQuestionCondition(), isNotNull(issueThreadInteractions.dismissedAt)),
  )).orderBy(desc(issueThreadInteractions.createdAt), desc(issueThreadInteractions.id)).limit(51);
  return { questions: rows.slice(0, 50), truncated: rows.length > 50, guidance: TASK_QUESTION_GUIDANCE };
}
