import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { companySecrets } from "./company_secrets.js";

/**
 * Microvac (ADR 0019): which agents get a vault secret. One row per secret
 * whose scope Microvac manages (set from a secret request card or the Secrets
 * page). The scope is applied as agent env bindings (`env.<envKey>` →
 * `secret_ref`); `all` also reaches agents created later.
 */
export const microvacSecretScopes = pgTable(
  "microvac_secret_scopes",
  {
    secretId: uuid("secret_id").primaryKey().references(() => companySecrets.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** requester | all | agents */
    scope: text("scope").notNull(),
    envKey: text("env_key").notNull(),
    /** The agent that asked for the secret, for the `requester` scope. */
    requesterAgentId: uuid("requester_agent_id"),
    /** The ticked agents of the `agents` scope. */
    agentIds: uuid("agent_ids").array().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyScopeIdx: index("microvac_secret_scopes_company_scope_idx").on(table.companyId, table.scope),
  }),
);
