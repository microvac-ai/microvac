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
  return [...map.entries()].map(([key, items]) => ({ key, items })).sort((a, b) => a.key.localeCompare(b.key));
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
  const hasMissingRequiredComment = decidedItems.some((item) => {
    const draft = draftFor(item.id);
    return (draft.decision === "rework" || draft.decision === "reject") && draft.comment.trim() === "";
  });

  async function submit(mode: SubmitMode) {
    if (submitting) return;
    setSubmitError(null);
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
      const failedCount = Object.keys(nextFailed).length;
      if (failedCount > 0) setSubmitError(T("pages.Publications.lotPartialFailure", { value: failedCount }));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  }

  return { draftFor, setDecision, setComment, decidedItems, undecidedItems, hasMissingRequiredComment, submit, submitting, submitError, failedById };
}

function LotPicker({
  lots,
  selectedLotKey,
  onSelect,
}: {
  lots: LotGroup[];
  selectedLotKey: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <div role="group" aria-label={T("pages.Publications.lotPickALot")} className="flex flex-wrap gap-1.5">
      {lots.map((lot) => (
        <Button
          key={lot.key}
          type="button"
          size="sm"
          variant={lot.key === selectedLotKey ? "secondary" : "outline"}
          aria-pressed={lot.key === selectedLotKey}
          onClick={() => onSelect(lot.key)}
          data-testid="lot-review-tab"
        >
          {T("pages.Publications.lotPillLabel", { lotKey: lot.key, count: lot.items.length })}
        </Button>
      ))}
    </div>
  );
}

function LotActionsFooter({
  items,
  decidedItems,
  undecidedItems,
  hasAnyDecision,
  hasMissingRequiredComment,
  submitting,
  busy,
  onSubmit,
  draftFor,
}: {
  items: Publication[];
  decidedItems: Publication[];
  undecidedItems: Publication[];
  hasAnyDecision: boolean;
  hasMissingRequiredComment: boolean;
  submitting: boolean;
  busy: boolean;
  onSubmit: (mode: SubmitMode) => void;
  draftFor: (id: string) => LotDraft;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
      <p className="text-xs text-muted-foreground">
        {T("pages.Publications.lotSummary", {
          approved: items.filter((item) => draftFor(item.id).decision === "approve").length,
          rework: items.filter((item) => draftFor(item.id).decision === "rework").length,
          rejected: items.filter((item) => draftFor(item.id).decision === "reject").length,
          pending: undecidedItems.length,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {!hasAnyDecision ? (
          <Button size="sm" disabled={submitting || busy} onClick={() => onSubmit("approveAll")}>
            {T("pages.Publications.lotApproveAllButton")}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" disabled={submitting || busy || hasMissingRequiredComment}
              onClick={() => onSubmit("onlyDecided")}>
              {T("pages.Publications.lotSendOnlyDecided", { value: decidedItems.length })}
            </Button>
            <Button size="sm" disabled={submitting || busy || hasMissingRequiredComment}
              onClick={() => onSubmit("approveRestAndSend")}>
              {T("pages.Publications.lotApproveRestAndSend", { value: undecidedItems.length })}
            </Button>
          </>
        )}
      </div>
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
  const hasAnyDecision = review.decidedItems.length > 0;

  if (lots.length === 0) {
    return (
      <div className="space-y-2">
        <EmptyState message={T("pages.Publications.lotNoneToReview")} />
        <p className="text-xs text-muted-foreground" data-testid="lot-review-no-lot-hint">{T("pages.Publications.lotNoLotHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground" data-testid="lot-review-no-lot-hint">{T("pages.Publications.lotNoLotHint")}</p>
      <LotPicker lots={lots} selectedLotKey={selectedLotKey} onSelect={setSelectedLotKey} />

      {review.submitError ? <p role="alert" className="text-sm text-destructive">{review.submitError}</p> : null}

      <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory xl:grid xl:grid-cols-5 xl:overflow-visible xl:snap-none">
        {items.map((item) => (
          <LotReviewCard
            key={item.id}
            item={item}
            draft={review.draftFor(item.id)}
            verdicts={verdictsByItemId.get(item.id)}
            busy={busy || review.submitting}
            failure={review.failedById[item.id] ?? null}
            onSetDecision={(decision) => review.setDecision(item.id, decision)}
            onSetComment={(comment) => review.setComment(item.id, comment)}
            onSaveContent={(content) => onUpdateContent(item, content).then(() => undefined)}
          />
        ))}
      </div>

      <LotActionsFooter
        items={items}
        decidedItems={review.decidedItems}
        undecidedItems={review.undecidedItems}
        hasAnyDecision={hasAnyDecision}
        hasMissingRequiredComment={review.hasMissingRequiredComment}
        submitting={review.submitting}
        busy={busy}
        onSubmit={review.submit}
        draftFor={review.draftFor}
      />
    </div>
  );
}
