import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

/**
 * One row per pull request whose CI Microvac watches for an issue while no
 * agent run is active. The native scheduler polls `watching` rows at
 * `next_poll_at`; a terminal row (`completed`, `anomaly`, `cancelled`) is kept
 * as the audit of what was concluded and which comment woke the assignee.
 */
export const issuePrCiWatches = pgTable(
  "issue_pr_ci_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    headSha: text("head_sha"),
    headShaSeenAt: timestamp("head_sha_seen_at", { withTimezone: true }),
    /** watching | completed | anomaly | cancelled */
    status: text("status").notNull().default("watching"),
    /** success | failure | pr_closed | pr_merged | no_checks | timed_out | unavailable */
    conclusion: text("conclusion"),
    failureCount: integer("failure_count").notNull().default(0),
    lastError: text("last_error"),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true }).notNull().defaultNow(),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    resultCommentId: uuid("result_comment_id"),
    requestedByAgentId: uuid("requested_by_agent_id"),
    requestedByUserId: text("requested_by_user_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    activeIssueIdx: uniqueIndex("issue_pr_ci_watches_active_issue_uq")
      .on(table.companyId, table.issueId)
      .where(sql`${table.status} = 'watching'`),
    duePollIdx: index("issue_pr_ci_watches_due_poll_idx")
      .on(table.nextPollAt, table.id)
      .where(sql`${table.status} = 'watching'`),
    companyIssueIdx: index("issue_pr_ci_watches_company_issue_idx").on(table.companyId, table.issueId),
  }),
);
