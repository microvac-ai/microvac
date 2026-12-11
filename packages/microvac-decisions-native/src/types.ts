/**
 * The part of an attention card (`AttentionItem` of `@paperclipai/shared`,
 * returned by `GET /companies/:id/attention`) this plugin reads. Declared here
 * so the plugin depends on Microvac UI only, not on host packages.
 */

export type AttentionSourceKind =
  | "issue_thread_interaction"
  | "decision"
  | "approval"
  | "budget_alert"
  | "join_request"
  | (string & {});

/** MON-1238: severity is demoted to a small Critical/High-only badge, never the card's accent. */
export type AttentionSeverity = "critical" | "high" | "medium" | "low";

export interface AttentionSubject {
  id: string;
  title: string | null;
  identifier: string | null;
  href: string | null;
  metadata?: Record<string, unknown>;
}

export interface AttentionProjectRef {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}

export interface AttentionItem {
  id: string;
  /** Present on the server-merged all-companies feed. */
  companyId?: string;
  /** Present only on the server-merged all-companies feed. */
  companyName?: string;
  /** Present only on the server-merged all-companies feed: the company's task prefix (e.g. "MON"). */
  companyIssuePrefix?: string;
  /** Present only on the server-merged all-companies feed. */
  companyLogoUrl?: string | null;
  sourceKind: AttentionSourceKind;
  subject: AttentionSubject;
  whyNow: string;
  dismissalKey: string;
  dismissal: { kind: string; snoozedUntil: string | null; isActive: boolean } | null;
  activityAt: string;
  createdAt: string;
  relatedIssue: AttentionSubject | null;
  project: AttentionProjectRef | null;
  originAgentName: string | null;
  requester?: { kind: "agent" | "user"; id: string; name: string | null } | null;
  providerLimit?: { state: string } | null;
  archivedAt: string | null;
  snoozedUntil: string | null;
  detail: ({ kind: string; approvalType?: string } & Record<string, unknown>) | null;
  /** MON-1238: drives the card's tone via `decisions.tone`/`decisions.severityBadge`. */
  severity: AttentionSeverity;
}

export interface AttentionFeed {
  items: AttentionItem[];
}

/** Props the host gives the `interaction-card` slot: the upstream card's (only what this plugin reads is typed). */
export interface InteractionCardProps {
  interaction: { id: string; kind: string; status: string; title?: string | null };
  presentationVariant?: "default" | "coordinator-decision";
  [prop: string]: unknown;
}
