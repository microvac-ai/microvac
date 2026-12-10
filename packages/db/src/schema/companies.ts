import type { InteractionResolverGovernance } from "@paperclipai/shared";
import type { DecisionTypeColorPrefs } from "@paperclipai/shared";
import type { DashboardActivitySummaryPrefs } from "@paperclipai/shared";
import type { ProjectPausePrefs } from "@paperclipai/shared";
import { numeric, pgTable, uuid, text, integer, timestamp, boolean, jsonb, uniqueIndex } from "drizzle-orm/pg-core";

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").notNull().default("active"),
    pauseReason: text("pause_reason"),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    issuePrefix: text("issue_prefix").notNull().default("PAP"),
    issueCounter: integer("issue_counter").notNull().default(0),
    budgetMonthlyCents: integer("budget_monthly_cents").notNull().default(0),
    spendMonthUtc: text("spend_month_utc"),
    spentMonthlyCents: numeric("spent_monthly_cents", { precision: 24, scale: 7, mode: "number" }).notNull().default(0),
    defaultResponsibleUserId: text("default_responsible_user_id"),
    // PAP-749 task 1d-lite: the company's default decision owner. When set,
    // ownerless "Needs You" cards route to this user's "For you" list instead of
    // the claimable Unassigned pool. Attribution (`defaultResponsibleUserId`) is
    // deliberately NOT reused for this — the plan forbids routing by
    // responsibility, so decision ownership is its own setting.
    defaultDecisionOwnerUserId: text("default_decision_owner_user_id"),
    // PAP-749 task 1d: the budget owner. A budget hard stop also goes to this
    // user's "For you" list (Raise limit / Keep paused) while the Company view
    // keeps showing it. Placement only; it grants no authority.
    budgetOwnerUserId: text("budget_owner_user_id"),
    requireBoardApprovalForNewAgents: boolean("require_board_approval_for_new_agents")
      .notNull()
      .default(false),
    interactionResolverGovernance: jsonb("interaction_resolver_governance")
      .$type<InteractionResolverGovernance>()
      .notNull()
      .default({}),
    // MON-1244: elevated from the per-browser localStorage preference
    // (MON-1225) to a company-wide setting.
    // MON-1336: enabled by default (left border + tinted badge reads as a
    // sane default now) in lock-step with defaultDecisionTypeColorPrefs() in
    // packages/shared/src/decision-type-colors.ts — keep both in sync. This
    // only sets the default for a NEW row; it never overwrites a company's
    // already-stored preference.
    // MON-1410 round 5/6: grill_question's recommended hue moved to cyan —
    // new companies inherit that directly instead of the retired blue.
    decisionTypeColorPrefs: jsonb("decision_type_color_prefs")
      .$type<DecisionTypeColorPrefs>()
      .notNull()
      .default({
        enabled: true,
        colors: { grill_question: "cyan", gate_confirmation: "amber", artifact_validation: "violet" },
      }),
    // MON-1346: company-wide toggle + rolling-window period for the
    // dashboard's periodic "activity since last period" narrative summary
    // card. Disabled by default; server-side cadence (not per-user).
    dashboardActivitySummaryPrefs: jsonb("dashboard_activity_summary_prefs")
      .$type<DashboardActivitySummaryPrefs>()
      .notNull()
      .default({ enabled: false, periodHours: 24 }),
    // Microvac ADR 0030: resume behaviour of a snooze reaching its date, and
    // the default of « Reactivate the project » on task create/assign. Keep in
    // sync with defaultProjectPausePrefs() in packages/shared/src/project-pause.ts.
    projectPausePrefs: jsonb("project_pause_prefs")
      .$type<ProjectPausePrefs>()
      .notNull()
      .default({ resumeBehaviour: "resume_notify", reactivateOnTaskDefault: false }),
    feedbackDataSharingEnabled: boolean("feedback_data_sharing_enabled")
      .notNull()
      .default(false),
    feedbackDataSharingConsentAt: timestamp("feedback_data_sharing_consent_at", { withTimezone: true }),
    feedbackDataSharingConsentByUserId: text("feedback_data_sharing_consent_by_user_id"),
    feedbackDataSharingTermsVersion: text("feedback_data_sharing_terms_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    issuePrefixUniqueIdx: uniqueIndex("companies_issue_prefix_idx").on(table.issuePrefix),
  }),
);
