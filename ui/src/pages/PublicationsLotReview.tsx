import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { currentReviewStage, type PublicationVerdictDecision } from "@paperclipai/shared";
import { t as T } from "@/i18n";
import { queryKeys } from "@/lib/queryKeys";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import {
  publicationLotKey,
  publicationsApi,
  type BulkPublicationDecision,
  type Publication,
  type PublicationItemResult,
  type PublicationVerdict,
} from "@/api/publications";
import { LotReviewCard, EMPTY_DRAFT, type LotDraft, type LotVerdictChoice } from "./PublicationsLotReviewCard";

// MON-2096: the Publications page's new Relecture tab. Antoine picks a lot
// (publications sharing `content.lotKey`, ADR 0042 "Content lot"), sees its
// contents side by side, gives each a verdict and sends. Reuses the
// content-stage model and the `.item-verdict-action` colour treatment
// already in `ui/src/index.css` (same one `IssueThreadInteractionCard` uses
// for its own approve/reject/defer buttons) rather than the sketch's own
// markup (ticket: "Reprendre les composants et les couleurs du thème de
// Microvac, pas le code de la maquette"). The per-card UI lives in
// PublicationsLotReviewCard.tsx; this file owns lot grouping, drafts and
// the send actions (AC6/AC7/AC9/AC10).

type SubmitMode = "approveAll" | "onlyDecided" | "approveRestAndSend";
type LotGroup = { key: string; items: Publication[] };

function draftStorageKey(companyId: string, lotKey: string): string {
  return `paperclip.publications.lot-draft.${companyId}.${lotKey}`;
}

function loadDrafts(companyId: string, lotKey: string): Record<string, LotDraft> {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(companyId, lotKey));
    return raw ? (JSON.parse(raw) as Record<string, LotDraft>) : {};
  } catch {
    return {};
  }
}

function saveDrafts(companyId: string, lotKey: string, drafts: Record<string, LotDraft>): void {
  try {
    const key = draftStorageKey(companyId, lotKey);
    if (Object.keys(drafts).length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(drafts));
  } catch {
    // Storage unavailable (private browsing, quota): the page still works, it just cannot restore drafts later.
  }
}

/** The producer numbers the contents of a lot with `content.postId`; creation order settles the rest. */
function compareInLot(a: Publication, b: Publication): number {
  const place = (item: Publication) => (typeof item.content.postId === "string" ? item.content.postId : "");
  return place(a).localeCompare(place(b), undefined, { numeric: true }) || a.createdAt.localeCompare(b.createdAt);
}

/** A key that ends with an ISO week ("L-2026-W50") reads as its week; any other key is shown as it is. */
function lotLabel(key: string): string {
  const week = /\d{4}-W(\d{2})$/.exec(key);
  return week ? T("pages.Publications.lotWeek", { value: Number(week[1]) }) : key;
}

/** "2 approved, 1 to correct", without the verdicts nobody gave. */
function countVerdicts(decisions: readonly (PublicationVerdictDecision | null)[]): string {
  const count = (decision: PublicationVerdictDecision | null) => decisions.filter((entry) => entry === decision).length;
  const approved = count("approve");
  const rework = count("rework");
  const rejected = count("reject");
  const pending = count(null);
  return [
    approved === 1 ? T("pages.Publications.lotCountApprovedOne") : approved ? T("pages.Publications.lotCountApproved", { value: approved }) : "",
    rework ? T("pages.Publications.lotCountRework", { value: rework }) : "",
    rejected === 1 ? T("pages.Publications.lotCountRejectedOne") : rejected ? T("pages.Publications.lotCountRejected", { value: rejected }) : "",
    pending ? T("pages.Publications.lotCountPending", { value: pending }) : "",
  ].filter(Boolean).join(", ");
}

/** Groups publications that are still under review by their `content.lotKey` (ADR 0042). */
function groupIntoLots(publications: Publication[]): LotGroup[] {
  const map = new Map<string, Publication[]>();
  for (const item of publications) {
    if (currentReviewStage(item) === null) continue;
    const key = publicationLotKey(item.content);
    if (!key) continue;
    const items = map.get(key) ?? [];
    items.push(item);
    map.set(key, items);
  }
  return [...map.entries()].map(([key, items]) => ({ key, items: items.sort(compareInLot) })).sort((a, b) => a.key.localeCompare(b.key));
}

/** Keeps the selected lot pointed at a lot that still exists, defaulting to the first one. */
function useSelectedLot(lots: LotGroup[]): [string | null, (key: string) => void] {
  const [selectedLotKey, setSelectedLotKey] = useState<string | null>(null);
  useEffect(() => {
    if (selectedLotKey && lots.some((lot) => lot.key === selectedLotKey)) return;
    setSelectedLotKey(lots[0]?.key ?? null);
  }, [lots, selectedLotKey]);
  return [selectedLotKey, setSelectedLotKey];
}

/** Builds the bulk-decide payload for one of the three AC7 send modes. */
function buildBulkDecisions(
  mode: SubmitMode,
  items: Publication[],
  decidedItems: Publication[],
  undecidedItems: Publication[],
  draftFor: (id: string) => LotDraft,
): BulkPublicationDecision[] {
  if (mode === "approveAll") {
    return items.map((item) => ({ id: item.id, expectedVersion: item.version, decision: "approve" as const }));
  }
  const decided = decidedItems.map((item) => {
    const draft = draftFor(item.id);
    return {
      id: item.id,
      expectedVersion: item.version,
      decision: draft.decision as PublicationVerdictDecision,
      comment: draft.comment.trim() || undefined,
    };
  });
  if (mode !== "approveRestAndSend") return decided;
  return [...decided, ...undecidedItems.map((item) => ({ id: item.id, expectedVersion: item.version, decision: "approve" as const }))];
}

/** Owns the per-lot draft state (persisted to localStorage, AC10) and the send actions (AC6/AC7/AC9). */
function useLotReview(
  companyId: string,
  selectedLotKey: string | null,
  items: Publication[],
  onSubmitDecisions: (decisions: BulkPublicationDecision[]) => Promise<{ results: PublicationItemResult<Publication>[] }>,
) {
  const [drafts, setDrafts] = useState<Record<string, LotDraft>>({});
  const [failedById, setFailedById] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentSummary, setSentSummary] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedLotKey) { setDrafts({}); return; }
    setDrafts(loadDrafts(companyId, selectedLotKey));
  }, [companyId, selectedLotKey]);

  useEffect(() => {
    if (!selectedLotKey) return;
    saveDrafts(companyId, selectedLotKey, drafts);
  }, [companyId, selectedLotKey, drafts]);

  function draftFor(id: string): LotDraft {
    return drafts[id] ?? EMPTY_DRAFT;
  }
  function setDecision(id: string, decision: LotVerdictChoice | null) {
    setDrafts((previous) => ({ ...previous, [id]: { decision, comment: previous[id]?.comment ?? "" } }));
  }
  function setComment(id: string, comment: string) {
    setDrafts((previous) => ({ ...previous, [id]: { decision: previous[id]?.decision ?? null, comment } }));
  }

  const decidedItems = items.filter((item) => draftFor(item.id).decision !== null);
  const undecidedItems = items.filter((item) => draftFor(item.id).decision === null);
  const missingCommentIndex = items.findIndex((item) => {
    const draft = draftFor(item.id);
    return (draft.decision === "rework" || draft.decision === "reject") && draft.comment.trim() === "";
  });

  async function submit(mode: SubmitMode) {
    if (submitting) return;
    setSubmitError(null);
    setSentSummary(null);
    const decisions = buildBulkDecisions(mode, items, decidedItems, undecidedItems, draftFor);
    if (decisions.length === 0) return;
    setSubmitting(true);
    try {
      const { results } = await onSubmitDecisions(decisions);
      const nextFailed: Record<string, string> = {};
      for (const result of results) if (!result.ok) nextFailed[result.id] = result.error;
      setDrafts((previous) => {
        const next = { ...previous };
        for (const result of results) if (result.ok) delete next[result.id];
        return next;
      });
      setFailedById(nextFailed);
      const accepted = new Set(results.filter((result) => result.ok).map((result) => result.id));
      const sent = decisions.filter((decision) => accepted.has(decision.id)).map((decision) => decision.decision);
      if (sent.length > 0) setSentSummary(countVerdicts(sent));
      const failedCount = Object.keys(nextFailed).length;
      if (failedCount > 0) setSubmitError(T("pages.Publications.lotPartialFailure", { value: failedCount }));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  }

  return { draftFor, setDecision, setComment, decidedItems, undecidedItems, missingCommentIndex, submit, submitting, submitError, sentSummary, failedById };
}

function LotPicker({
  lots,
  selectedLotKey,
  disabled,
  onSelect,
}: {
  lots: LotGroup[];
  selectedLotKey: string | null;
  disabled: boolean;
  onSelect: (key: string) => void;
}) {
  return (
    <div role="group" aria-label={T("pages.Publications.lotPickALot")} className="flex flex-wrap gap-1.5">
      {lots.map((lot) => (
        <Button
          key={lot.key}
          type="button"
          size="sm"
          className="border border-border aria-pressed:border-foreground"
          variant={lot.key === selectedLotKey ? "secondary" : "outline"}
          aria-pressed={lot.key === selectedLotKey}
          disabled={disabled}
          title={lot.key}
          onClick={() => onSelect(lot.key)}
          data-testid="lot-review-tab"
        >
          {T("pages.Publications.lotPillLabel", { lotKey: lotLabel(lot.key), count: lot.items.length })}
        </Button>
      ))}
    </div>
  );
}

function LotSendButtons({ decided, undecided, disabled, onSubmit }: {
  decided: number;
  undecided: number;
  disabled: boolean;
  onSubmit: (mode: SubmitMode) => void;
}) {
  if (decided === 0) {
    return (
      <Button disabled={disabled} onClick={() => onSubmit("approveAll")}>
        {undecided === 1 ? T("pages.Publications.lotApproveAllOne") : T("pages.Publications.lotApproveAll", { value: undecided })}
      </Button>
    );
  }
  if (undecided === 0) {
    return (
      <Button disabled={disabled} onClick={() => onSubmit("onlyDecided")}>
        {decided === 1 ? T("pages.Publications.lotSendMineOne") : T("pages.Publications.lotSendMine", { value: decided })}
      </Button>
    );
  }
  return (
    <>
      <Button variant="outline" disabled={disabled} onClick={() => onSubmit("onlyDecided")}>
        {decided === 1 ? T("pages.Publications.lotSendOnlyDecidedOne") : T("pages.Publications.lotSendOnlyDecided", { value: decided })}
      </Button>
      <Button disabled={disabled} onClick={() => onSubmit("approveRestAndSend")}>
        {undecided === 1 ? T("pages.Publications.lotApproveRestAndSendOne") : T("pages.Publications.lotApproveRestAndSend", { value: undecided })}
      </Button>
    </>
  );
}

/** Stays in view under the columns: what is decided, what blocks the send, and the send itself. */
function LotSendBar({ review, editing, busy }: { review: ReturnType<typeof useLotReview>; editing: boolean; busy: boolean }) {
  const { decidedItems, undecidedItems, missingCommentIndex, draftFor } = review;
  const decisions = [...decidedItems, ...undecidedItems].map((item) => draftFor(item.id).decision);
  const status = editing
    ? T("pages.Publications.lotKeepVersionFirst")
    : missingCommentIndex >= 0
      ? T("pages.Publications.lotCommentMissingOn", { value: missingCommentIndex + 1 })
      : decidedItems.length === 0
        ? T("pages.Publications.lotNoVerdictYet")
        : `${countVerdicts(decisions)}.`;
  return (
    // `md:-bottom-6` cancels the bottom padding of the page, and `after:` fills the
    // gap above the mobile nav: the columns must not show through under the bar.
    <div className="mobile-nav-composer sticky bottom-(--tc-composer-bottom) z-20 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-3 after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-background md:-bottom-6 md:after:hidden">
      <p role="status" className="text-sm text-muted-foreground" data-testid="lot-review-status">{status}</p>
      <div className="flex flex-wrap gap-2">
        <LotSendButtons
          decided={decidedItems.length}
          undecided={undecidedItems.length}
          disabled={busy || review.submitting || editing || missingCommentIndex >= 0}
          onSubmit={review.submit}
        />
      </div>
    </div>
  );
}

function LotSentNotice({ summary }: { summary: string | null }) {
  return (
    <div role="status">
      {summary ? (
        <p className="text-sm font-medium text-foreground" data-testid="lot-review-sent">{T("pages.Publications.lotSent", { value: summary })}</p>
      ) : null}
    </div>
  );
}

export function PublicationsLotReview({
  companyId,
  publications,
  busy,
  onSubmitDecisions,
  onUpdateContent,
}: {
  companyId: string;
  publications: Publication[];
  busy: boolean;
  onSubmitDecisions: (decisions: BulkPublicationDecision[]) => Promise<{ results: PublicationItemResult<Publication>[] }>;
  onUpdateContent: (item: Publication, content: Record<string, unknown>) => Promise<Publication>;
}) {
  const lots = useMemo(() => groupIntoLots(publications), [publications]);
  const [selectedLotKey, setSelectedLotKey] = useSelectedLot(lots);
  const currentLot = lots.find((lot) => lot.key === selectedLotKey) ?? null;
  const items = currentLot?.items ?? [];

  const verdictQueries = useQueries({
    queries: items.map((item) => ({
      queryKey: queryKeys.publications.verdicts(item.id),
      queryFn: () => publicationsApi.listVerdicts(companyId, item.id),
      enabled: !!companyId,
    })),
  });
  const verdictsByItemId = useMemo(() => {
    const map = new Map<string, PublicationVerdict[]>();
    items.forEach((item, index) => map.set(item.id, verdictQueries[index]?.data ?? []));
    return map;
  }, [items, verdictQueries]);

  const review = useLotReview(companyId, selectedLotKey, items, onSubmitDecisions);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = items.some((item) => item.id === editingId);
  const hasContentWithoutLot = publications.some((item) => publicationLotKey(item.content) === null);

  async function keepMyVersion(base: Publication, content: Record<string, unknown>) {
    await onUpdateContent(base, content);
    review.setDecision(base.id, "approve");
    review.setComment(base.id, "");
    setEditingId(null);
  }

  if (lots.length === 0) {
    return (
      <div className="space-y-2">
        <LotSentNotice summary={review.sentSummary} />
        <EmptyState message={T("pages.Publications.lotNoneToReview")} />
        <p className="text-xs text-muted-foreground" data-testid="lot-review-no-lot-hint">{T("pages.Publications.lotNoLotHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{T("pages.Publications.lotIntro")}</p>
      <LotPicker lots={lots} selectedLotKey={selectedLotKey} disabled={editing || review.submitting} onSelect={setSelectedLotKey} />
      <LotSentNotice summary={review.sentSummary} />
      {review.submitError ? <p role="alert" className="text-sm text-destructive">{review.submitError}</p> : null}

      <div className="publication-lot-columns">
        {items.map((item, index) => (
          <LotReviewCard
            key={item.id}
            item={item}
            position={index + 1}
            total={items.length}
            draft={review.draftFor(item.id)}
            verdicts={verdictsByItemId.get(item.id)}
            busy={busy || review.submitting || (editing && item.id !== editingId)}
            failure={review.failedById[item.id] ?? null}
            editing={item.id === editingId}
            onEditingChange={(next) => setEditingId(next ? item.id : null)}
            onSetDecision={(decision) => review.setDecision(item.id, decision)}
            onSetComment={(comment) => review.setComment(item.id, comment)}
            onSaveContent={keepMyVersion}
          />
        ))}
      </div>

      {hasContentWithoutLot ? (
        <p className="text-xs text-muted-foreground" data-testid="lot-review-no-lot-hint">{T("pages.Publications.lotNoLotHint")}</p>
      ) : null}
      <LotSendBar review={review} editing={editing} busy={busy} />
    </div>
  );
}
