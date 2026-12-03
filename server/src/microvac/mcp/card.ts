import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, eq, isNull, notInArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issues } from "@paperclipai/db";
import type { MicrovacConfigConfirmation, MicrovacConfigKey } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { issueService } from "../../services/index.js";
import { askOnIssue, confirmationText, type RunSource } from "../config/card.js";
import type { ConfirmationAnswer, ConfirmationCard, ConfirmationCardPlace } from "../config/confirmations.js";

/**
 * Confirmations asked from an MCP client (ADR 0014, slice 4). The server asks
 * the human through an MCP form elicitation when the client supports it
 * (Hermes Desktop shows it as a card whose answer never reaches the model).
 * Otherwise, or when the elicitation fails, the card goes on the company's
 * standing issue "Microvac configuration requests" and waits up to 24 hours.
 */

/** What the elicitation card answered. */
export type ElicitedAnswer = { action: "accept" | "decline" | "cancel" };

/** The text shown in the elicitation card. */
export interface ElicitationText {
  title: string;
  prompt: string;
  detailsMarkdown: string;
}

/** The MCP call the configuration tools run in. */
export interface McpCallScope {
  companyId: string;
  userId: string;
  /** Asks the human through the client; absent when the client cannot elicit. */
  elicit?: (text: ElicitationText) => Promise<ElicitedAnswer>;
}

const scope = new AsyncLocalStorage<McpCallScope>();

/** Runs `work` as part of the MCP call `call`. */
export function inMcpCall<T>(call: McpCallScope, work: () => Promise<T>): Promise<T> {
  return scope.run(call, work);
}

export const STANDING_ISSUE_ORIGIN = { kind: "microvac_config", id: "mcp-confirmations" } as const;
export const STANDING_ISSUE_TITLE = "Microvac configuration requests";

/**
 * The open standing issue of a company, created on first use. It has no
 * assignee, so no agent runs on it: it only carries the cards.
 */
export function standingIssues(db: Db): (companyId: string) => Promise<string> {
  return async (companyId) => {
    const [open] = await db
      .select({ id: issues.id })
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          eq(issues.originKind, STANDING_ISSUE_ORIGIN.kind),
          eq(issues.originId, STANDING_ISSUE_ORIGIN.id),
          isNull(issues.hiddenAt),
          notInArray(issues.status, ["done", "cancelled"]),
        ),
      )
      .orderBy(asc(issues.createdAt))
      .limit(1);
    if (open) return open.id;
    const created = await issueService(db).create(companyId, {
      title: STANDING_ISSUE_TITLE,
      description:
        "Configuration changes asked from an MCP client (such as Hermes Desktop) that could not show a confirmation card. Each card here applies its change when an instance admin accepts it.",
      status: "todo",
      priority: "medium",
      originKind: STANDING_ISSUE_ORIGIN.kind,
      originId: STANDING_ISSUE_ORIGIN.id,
    });
    return created.id;
  };
}

/**
 * The card for every confirmation: MCP calls are asked through the client
 * or the standing issue; every other request uses `issueCard`.
 */
export function mcpAwareConfirmationCard(
  db: Db,
  issueCard: ConfirmationCard,
  source: Pick<RunSource, "isInstanceAdmin">,
  standing: (companyId: string) => Promise<string> = standingIssues(db),
): ConfirmationCard {
  /** Answers given in elicitation cards, until the desk reads them. */
  const elicited = new Map<string, ConfirmationAnswer>();
  return {
    async ask(confirmation: MicrovacConfigConfirmation, key: MicrovacConfigKey): Promise<ConfirmationCardPlace> {
      const call = confirmation.actor.type === "mcp" ? scope.getStore() : undefined;
      if (!call) return issueCard.ask(confirmation, key);
      if (call.elicit) {
        try {
          const answer = await call.elicit(confirmationText(confirmation, key));
          let result: ConfirmationAnswer;
          if (answer.action !== "accept") {
            result = { status: "rejected", userId: call.userId, reason: `The change was ${answer.action === "decline" ? "refused" : "dismissed"} in the MCP client` };
          } else if (!(await source.isInstanceAdmin(call.userId))) {
            result = { status: "rejected", userId: call.userId, reason: "Only an instance admin can accept a configuration change" };
          } else {
            result = { status: "accepted", userId: call.userId };
          }
          elicited.set(confirmation.id, result);
          return { companyId: call.companyId, issueId: null, interactionId: null };
        } catch (error) {
          logger.warn({ err: error, confirmationId: confirmation.id }, "MCP elicitation failed; asking on the standing issue");
        }
      }
      const issueId = await standing(call.companyId);
      return askOnIssue(db, confirmation, key, { companyId: call.companyId, issueId }, "none");
    },

    async answer(confirmation): Promise<ConfirmationAnswer> {
      if (confirmation.interactionId) return issueCard.answer(confirmation);
      const answer = elicited.get(confirmation.id);
      if (!answer) return { status: "rejected", userId: null, reason: "The answer was lost: the server restarted before applying it" };
      elicited.delete(confirmation.id);
      return answer;
    },
  };
}
