import { lazy, Suspense, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Agent, AttentionFeedQuery, AttentionItem } from "@paperclipai/shared";
import { accessApi } from "@/api/access";
import { agentsApi } from "@/api/agents";
import { attentionApi } from "@/api/attention";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { buildCompanyUserLabelMap } from "@/lib/company-members";
import { queryKeys } from "@/lib/queryKeys";
import { decisionQueuesApi } from "@/api/decisionQueues";
import { inboxDismissalsApi } from "@/api/inboxDismissals";
import { foldAttentionObligations } from "@/lib/attention-obligations";
import { attentionResponseEffort } from "@/microvac/attention-response-effort";
import { attentionToneStyle, severityBadge, sourceMeta } from "@/lib/attention";
import { decisionCardTypeForKind, decisionHueColorVar, decisionHueTintVars } from "@/lib/decision-type-colors";
import { useDecisionTypeColorPrefs } from "@/hooks/useDecisionTypeColorPrefs";
import { t, useTranslation } from "@/i18n";

/**
 * Decision building blocks of Microvac UI (ADR 0010): the attention feed,
 * snooze (the upstream decision triage data) and one answer form per kind of
 * decision, so a page plugin answers decisions without reaching into upstream
 * files. The forms are upstream's, loaded on first use and not modified.
 */

const AttentionInteractionResolver = lazy(() =>
  import("@/components/AttentionInteractionResolver").then((module) => ({ default: module.AttentionInteractionResolver })),
);
const DecisionResolver = lazy(() =>
  import("@/components/DecisionResolver").then((module) => ({ default: module.DecisionResolver })),
);
const ApprovalResolver = lazy(() =>
  import("@/components/AttentionQueueRow").then((module) => ({ default: module.ApprovalResolver })),
);
const JoinRequestResolver = lazy(() =>
  import("@/components/AttentionQueueRow").then((module) => ({ default: module.JoinRequestResolver })),
);
const DecisionHistoryPanel = lazy(() =>
  import("@/components/DecisionHistoryPanel").then((module) => ({ default: module.DecisionHistoryPanel })),
);
const BudgetAlertActions = lazy(() =>
  import("@/components/AttentionInlineVerbs").then((module) => ({ default: module.BudgetAlertActions })),
);

/** One page of the attention feed (`GET /companies/:id/attention`). */
function listAttention(companyId: string, query: AttentionFeedQuery = {}) {
  return attentionApi.list(companyId, query);
}

/**
 * Snoozes a card until `until` (ISO time) in the upstream decision triage,
 * the data the upstream Decisions page and the Questions plugin share.
 */
async function snooze(companyId: string, item: Pick<AttentionItem, "sourceKind" | "subject">, until: string): Promise<void> {
  await decisionQueuesApi.updateTriage(companyId, item.sourceKind, item.subject.id, { snoozedUntil: until });
}

/**
 * Wakes a snoozed card: clears its triage snooze and, when the Inbox snoozed
 * it for this person, removes that dismissal too.
 */
async function wake(
  companyId: string,
  item: Pick<AttentionItem, "sourceKind" | "subject" | "snoozedUntil" | "dismissal" | "dismissalKey">,
): Promise<void> {
  if (item.snoozedUntil) await decisionQueuesApi.updateTriage(companyId, item.sourceKind, item.subject.id, { snoozedUntil: null });
  if (item.dismissal?.isActive && item.dismissal.kind === "snooze") await inboxDismissalsApi.restore(companyId, item.dismissalKey);
}

export interface DecisionAnswerFormProps {
  item: AttentionItem;
  companyId: string;
  currentUserId?: string | null;
  agentMap?: Map<string, Agent>;
  /** Shown beside the form's own buttons (e.g. a disclosure toggle). */
  leading?: ReactNode;
}

function Loading() {
  const { t } = useTranslation();
  return <p className="text-xs text-muted-foreground">{t("microvac.decisions.loading")}</p>;
}

/**
 * The answer controls of one decision, in the compact "Needs You" layout
 * upstream built for its coordinator (ask, then the buttons). An answer
 * refreshes the attention feed, so the card leaves the list by itself.
 */
export function DecisionAnswerForm({ item, companyId, currentUserId, agentMap, leading }: DecisionAnswerFormProps) {
  useTranslation();
  return <Suspense fallback={<Loading />}>{answerForm({ item, companyId, currentUserId, agentMap, leading })}</Suspense>;
}

function answerForm({ item, companyId, currentUserId, agentMap, leading }: DecisionAnswerFormProps) {
  switch (item.sourceKind) {
    case "issue_thread_interaction": {
      const issueId = (item.subject.metadata?.issueId as string | undefined) ?? item.relatedIssue?.id;
      if (!issueId) return <p className="text-xs text-muted-foreground">{t("microvac.decisions.missingIssue")}</p>;
      return (
        <AttentionInteractionResolver
          companyId={companyId}
          issueId={issueId}
          interactionId={item.subject.id}
          agentMap={agentMap}
          currentUserId={currentUserId}
          // MON-1410 reopened round 9: the Decisions page's own `DecisionCard`
          // row already draws the full tinted shell + title — "nested" tells
          // the card to skip drawing a second one inside it (Antoine, 10/12:
          // "deux superpositions de cartes violettes").
          presentation="coordinator-decision-nested"
          audienceStated
          footerSlot={leading}
        />
      );
    }
    case "decision":
      return <DecisionResolver companyId={companyId} decisionId={item.subject.id} originIssue={item.relatedIssue} agentMap={agentMap} leading={leading} />;
    case "approval":
      return <ApprovalResolver item={item} companyId={companyId} toggle={leading} presentation="card" />;
    case "join_request":
      return <JoinRequestResolver item={item} companyId={companyId} toggle={leading} presentation="card" />;
    case "budget_alert":
      return <BudgetAlertActions item={item} companyId={companyId} leading={leading} />;
    default:
      return <p className="text-xs text-muted-foreground">{t("microvac.decisions.answerFromPage")}</p>;
  }
}

export interface DecisionHistoryProps {
  companyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The upstream "Decision history" side sheet: decided, expired and closed cards. */
export function DecisionHistory({ companyId, open, onOpenChange }: DecisionHistoryProps) {
  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: open,
  });
  const { data: directory } = useQuery({
    queryKey: queryKeys.access.companyUserDirectory(companyId),
    queryFn: () => accessApi.listUserDirectory(companyId),
    enabled: open,
  });
  const userLabelMap = useMemo(() => buildCompanyUserLabelMap(directory?.users), [directory?.users]);
  const { t } = useTranslation();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t("microvac.decisions.history")}</SheetTitle>
        </SheetHeader>
        <div className="p-4">
          {open ? (
            <Suspense fallback={<Loading />}>
              <DecisionHistoryPanel companyId={companyId} agents={agents ?? []} userLabelMap={userLabelMap} />
            </Suspense>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export const decisions = Object.freeze({
  listAttention,
  /** Folds a card's obligation evidence into its lead card, as the upstream page does. */
  foldObligations: foldAttentionObligations,
  responseEffort: attentionResponseEffort,
  snooze,
  wake,
  AnswerForm: DecisionAnswerForm,
  History: DecisionHistory,
  /**
   * The 5-tone vocabulary (MON-1238, since 1.6.0): accent/icon/chip classes
   * for a card's tone, its per-source label+icon, and the Critical/High-only
   * severity badge. Pulled from `@/lib/attention` so a native-plugin card
   * reads identically to the upstream queue row.
   */
  tone: attentionToneStyle,
  sourceMeta,
  severityBadge,
  /**
   * The company-wide "colour by decision type" setting (MON-1244, since
   * 1.6.0): whether it's on, the kind→bucket mapping and the CSS var for a
   * bucket's hue — the same three helpers `IssueThreadInteractionCard` uses
   * for its accent dot.
   */
  typeColor: Object.freeze({
    useDecisionTypeColorPrefs,
    cardTypeForKind: decisionCardTypeForKind,
    hueColorVar: decisionHueColorVar,
    // MON-1410 reopened (Sakura, round 6): the Decisions page needs the same
    // full bg+border tint as the issue thread's pending card, not only the
    // accent-dot colour var — see IssueThreadInteractionCard's decisionTint.
    hueTintVars: decisionHueTintVars,
  }),
});
