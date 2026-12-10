import type {
  CompanyStatus,
  IssueThreadInteractionKind,
  IssueThreadInteractionResolverPolicy,
  PauseReason,
} from "../constants.js";
import type { DecisionTypeColorPrefs } from "../decision-type-colors.js";
import type { DashboardActivitySummaryPrefs } from "../dashboard-activity-summary.js";
import type { ProjectPausePrefs } from "../project-pause.js";

export interface InteractionResolverKindGovernance {
  defaultPolicy?: IssueThreadInteractionResolverPolicy;
  cap?: IssueThreadInteractionResolverPolicy;
}

export type InteractionResolverGovernance = Partial<
  Record<IssueThreadInteractionKind, InteractionResolverKindGovernance>
>;

export interface Company {
  id: string;
  name: string;
  description: string | null;
  status: CompanyStatus;
  pauseReason: PauseReason | null;
  pausedAt: Date | null;
  issuePrefix: string;
  issueCounter: number;
  budgetMonthlyCents: number;
  spentMonthlyCents: number;
  defaultResponsibleUserId: string | null;
  /**
   * PAP-749 task 1d-lite: the company's default decision owner. When set,
   * ownerless attention cards route to this user's "For you" list; when null
   * they stay in the claimable Unassigned pool. Placement only — it never
   * grants authority, which the resolver policy still gates. Distinct from
   * {@link defaultResponsibleUserId}, which is attribution and is never used
   * to route cards.
   */
  defaultDecisionOwnerUserId: string | null;
  /**
   * PAP-749 task 1d: the budget owner. A budget hard stop also goes to this
   * user's "For you" list, with Raise limit / Keep paused, while the Company
   * view still shows it. `null` leaves the hard stop in Company only.
   * Placement only, like {@link defaultDecisionOwnerUserId}.
   */
  budgetOwnerUserId: string | null;
  requireBoardApprovalForNewAgents: boolean;
  interactionResolverGovernance: InteractionResolverGovernance;
  /**
   * MON-1244 — company-wide "colour by decision type" setting (Réglages
   * généraux > Apparence). Elevated from the per-browser localStorage
   * preference introduced in MON-1225: every viewer in the company now sees
   * the same mapping. Disabled by default; `colors` always carries all three
   * native decision types, defaulting to {@link RECOMMENDED_DECISION_TYPE_COLORS}.
   */
  decisionTypeColorPrefs: DecisionTypeColorPrefs;
  /**
   * MON-1346 — company-wide toggle + rolling-window period (hours) for the
   * Dashboard's periodic activity summary card. Disabled by default;
   * generation runs on an autonomous server cadence, not per-user visits.
   */
  dashboardActivitySummaryPrefs: DashboardActivitySummaryPrefs;
  /**
   * Microvac ADR 0030 — the resume behaviour of a snooze that reaches its
   * date, and the default of « Reactivate the project » on task create/assign.
   * Omitted by older servers/fixtures: use {@link defaultProjectPausePrefs}.
   */
  projectPausePrefs?: ProjectPausePrefs;
  feedbackDataSharingEnabled: boolean;
  feedbackDataSharingConsentAt: Date | null;
  feedbackDataSharingConsentByUserId: string | null;
  feedbackDataSharingTermsVersion: string | null;
  logoAssetId: string | null;
  logoUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}
