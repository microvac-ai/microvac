import type { Context } from "@deepseek-ai/cordis";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { issues, issueThreadInteractions } from "@paperclipai/db";
import type { IssueBlockReasonDetail } from "@paperclipai/shared";
import { CLOSED_ISSUE_STATUSES, type BlockReasonDefinition } from "../block-reasons/registry.js";

export const BLOCK_REASON_VAULT_SEALED = "vault_sealed";

const vaultUnlockPending = sql`${issueThreadInteractions.payload} -> 'vaultUnlock' ->> 'providerConfigId' is not null`;

/**
 * A run of the issue waits on a sealed vault (ADR 0023): a pending unlock
 * card is on the issue. Ranks before `awaiting_human_answer`, which the same
 * card also raises, because it says what the human has to do.
 */
export const vaultSealed: BlockReasonDefinition = {
  id: BLOCK_REASON_VAULT_SEALED,
  label: "Vault sealed",
  priority: 5,
  async detect(issueList, { db, companyId }) {
    const rows = await db
      .select({ id: issueThreadInteractions.id, issueId: issueThreadInteractions.issueId, title: issueThreadInteractions.title })
      .from(issueThreadInteractions)
      .where(and(
        eq(issueThreadInteractions.companyId, companyId),
        inArray(issueThreadInteractions.issueId, issueList.map((issue) => issue.id)),
        eq(issueThreadInteractions.kind, "request_secret"),
        eq(issueThreadInteractions.status, "pending"),
        vaultUnlockPending,
      ))
      .orderBy(asc(issueThreadInteractions.createdAt));
    const found = new Map<string, IssueBlockReasonDetail | null>();
    for (const row of rows) if (!found.has(row.issueId)) found.set(row.issueId, { text: row.title, interactionId: row.id });
    return found;
  },
  async candidates({ db, companyId }) {
    const rows = await db
      .selectDistinct({ id: issues.id })
      .from(issueThreadInteractions)
      .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
      .where(and(
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.kind, "request_secret"),
        eq(issueThreadInteractions.status, "pending"),
        vaultUnlockPending,
        eq(issues.companyId, companyId),
        notInArray(issues.status, [...CLOSED_ISSUE_STATUSES]),
        isNull(issues.hiddenAt),
      ));
    return rows.map((row) => row.id);
  },
};

/** Built-in kernel plugin registering the sealed-vault block reason. */
export const name = "microvac/vault-sealed-block-reason";
export const inject = ["blockReasons"];

export function apply(ctx: Context): void {
  ctx.blockReasons.register(vaultSealed);
}
