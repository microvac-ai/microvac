import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { t as T } from "@/i18n";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";
import { classifyError, describeError } from "@/api/errors";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { EmptyState } from "@/components/EmptyState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { publicationsApi, type Publication } from "@/api/publications";
import { PublicationsCalendar, PublicationsTimeline } from "./PublicationsSchedule";
import { AdvanceRequestsBanner, PlanningSectionsView } from "./Planning.sections";

/**
 * Planification (MON-2118, slice A of MON-2100 tranche 3/3): a dedicated
 * board view of the same publications data Publications.tsx already fetches
 * (`queryKeys.publications.list`, one cache entry, no duplicate source of
 * truth), split into sections by where each publication stands in the send
 * pipeline (ADR 0042). The fil/calendrier move here from Publications (no
 * longer shown as tabs there) because both are about *when* something
 * sends, not about reviewing its content.
 *
 * Deferred to a later slice (MON-2211): postpone/advance actions on an
 * already-scheduled item, the connector-less channel's "to publish / copy
 * text / paste link" flow, and explicit Europe/Paris time display.
 * Slice B.2: the advance-request banner (accept-advance, decline-advance)
 * and the real menu badge count (packages/microvac-publications/src/usePlanningCount.ts).
 * Slice B.3 (this file): repousser/avancer a scheduled item's date via
 * PATCH /schedule (row actions + sections, in Planning.sections.tsx).
 */

const DATE_AWAITING_STATUS = "send_authorization" as const;

/** An advance request genuinely waiting on a human: the server nulls `requestedScheduledAt` itself once it expires (`toPublication`), this re-checks it client-side so a stale fetch never shows an already-expired request. */
function isPendingAdvance(publication: Publication, now: Date): boolean {
  return (
    publication.status === "scheduled" &&
    publication.requestedScheduledAt !== null &&
    new Date(publication.requestedScheduledAt).getTime() > now.getTime()
  );
}

function isDueOrLate(publication: Publication, now: Date): boolean {
  if (publication.status !== "scheduled" || !publication.scheduledAt) return false;
  const scheduled = new Date(publication.scheduledAt);
  if (scheduled.getTime() <= now.getTime()) return true;
  return (
    scheduled.getFullYear() === now.getFullYear() &&
    scheduled.getMonth() === now.getMonth() &&
    scheduled.getDate() === now.getDate()
  );
}

/** Groups the plain list by where each publication stands in the send pipeline (ADR 0042). */
function usePlanningSections(publications: readonly Publication[]) {
  const now = new Date();
  const awaitingDate = useMemo(() => publications.filter((item) => item.status === DATE_AWAITING_STATUS), [publications]);
  const advanceRequests = useMemo(
    () => publications.filter((item) => isPendingAdvance(item, now)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [publications],
  );
  const scheduled = useMemo(
    () => publications.filter((item) => item.status === "scheduled" && !isDueOrLate(item, now)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [publications],
  );
  const dueOrLate = useMemo(
    () => publications.filter((item) => isDueOrLate(item, now)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [publications],
  );
  const published = useMemo(
    () => publications.filter((item) => item.status === "published" || item.status === "to_verify" || item.status === "failed"),
    [publications],
  );
  const cancelled = useMemo(() => publications.filter((item) => item.status === "cancelled"), [publications]);
  return { awaitingDate, advanceRequests, scheduled, dueOrLate, published, cancelled };
}

/** All server calls and shared error handling Planning's page body needs. */
function usePlanningMutations(
  selectedCompanyId: string | null,
  invalidateList: () => void,
  setActionError: (message: string | null) => void,
  onBulkConfirmed: () => void,
) {
  function mutationErrorHandler(action: string) {
    return (err: unknown) => {
      setActionError(describeError(err, { action }).body);
      if (classifyError(err) === "conflict") invalidateList();
    };
  }

  const planMutation = useMutation({
    mutationFn: ({ publication, scheduledAtIso }: { publication: Publication; scheduledAtIso: string }) =>
      publicationsApi.plan(selectedCompanyId!, publication.id, publication.version, scheduledAtIso),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Planning.confirmDate")),
  });

  // Fil/calendrier (MON-1789, moved here unchanged from Publications.tsx):
  // reschedules an already-planned send date through PATCH /schedule, not
  // /plan (which only applies to a publication still awaiting authorization).
  const scheduleMutation = useMutation({
    mutationFn: ({ publication, scheduledAt }: { publication: Publication; scheduledAt: string }) =>
      publicationsApi.schedule(selectedCompanyId!, publication.id, publication.version, scheduledAt),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.changeDate")),
  });

  const bulkConfirmMutation = useMutation({
    mutationFn: (items: Publication[]) =>
      Promise.all(
        items
          .filter((item): item is Publication & { proposedAt: string } => item.proposedAt !== null)
          .map((item) => publicationsApi.plan(selectedCompanyId!, item.id, item.version, item.proposedAt)),
      ),
    onSuccess: () => { setActionError(null); onBulkConfirmed(); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Planning.confirmTheSelection")),
  });

  const cancellationMutation = useMutation({
    mutationFn: ({ publication, restore }: { publication: Publication; restore: boolean }) =>
      (restore ? publicationsApi.restore : publicationsApi.cancel)(selectedCompanyId!, publication.id, publication.version),
    onSuccess: () => { setActionError(null); onBulkConfirmed(); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Planning.changeCancellation")),
  });

  // Advance-request banner (MON-2211, slice B.2): a human accepts or keeps the current date (publication_advance_requires_human).
  const advanceDecisionMutation = useMutation({
    mutationFn: ({ publication, accept }: { publication: Publication; accept: boolean }) =>
      (accept ? publicationsApi.acceptAdvance : publicationsApi.declineAdvance)(selectedCompanyId!, publication.id, publication.version),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Planning.acceptAdvance")),
  });

  return { planMutation, scheduleMutation, bulkConfirmMutation, cancellationMutation, advanceDecisionMutation };
}

/** Query + mutation wiring for the Planning page (MON-2221): kept out of `Planning()` to respect max-lines-per-function. */
function usePlanningPage() {
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();

  const [view, setView] = useState<"sections" | "timeline" | "calendar">("sections");
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => setBreadcrumbs([{ label: T("pages.Planning.planning") }]), [setBreadcrumbs]);

  const listKey = queryKeys.publications.list(selectedCompanyId ?? "");
  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: () => publicationsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
    // Advance requests and content-awaiting-a-date expire on their own (MON-2211,
    // slice B.2): refresh periodically so the banner and badge drop a request
    // the moment the server stops returning it, without needing a reload.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const listView = useQueryView(listQuery);
  const invalidateList = () => queryClient.invalidateQueries({ queryKey: listKey });

  const { planMutation, scheduleMutation, bulkConfirmMutation, cancellationMutation, advanceDecisionMutation } = usePlanningMutations(
    selectedCompanyId,
    invalidateList,
    setActionError,
    () => setCheckedIds(new Set()),
  );

  const publications = listQuery.data ?? [];
  const sections = usePlanningSections(publications);
  const cancel = (publication: Publication) => cancellationMutation.mutate({ publication, restore: false });
  const checkedProposals = sections.awaitingDate.filter((item) => checkedIds.has(item.id) && item.proposedAt !== null);

  return {
    selectedCompanyId,
    view,
    setView,
    checkedIds,
    setCheckedIds,
    actionError,
    listView,
    publications,
    sections,
    cancel,
    checkedProposals,
    planMutation,
    scheduleMutation,
    bulkConfirmMutation,
    cancellationMutation,
    advanceDecisionMutation,
  };
}

export function Planning() {
  const {
    selectedCompanyId,
    view,
    setView,
    checkedIds,
    setCheckedIds,
    actionError,
    listView,
    publications,
    sections,
    cancel,
    checkedProposals,
    planMutation,
    scheduleMutation,
    bulkConfirmMutation,
    cancellationMutation,
    advanceDecisionMutation,
  } = usePlanningPage();
  const { awaitingDate, advanceRequests, scheduled, dueOrLate, published, cancelled } = sections;

  if (!selectedCompanyId) {
    return <EmptyState icon={CalendarClock} message={T("pages.Publications.selectACompanyTo")} />;
  }
  if (listView.kind === "loading" || listView.kind === "reconnecting") return <PageSkeleton variant="detail" />;
  if (listView.kind === "error") {
    return (
      <QueryErrorState size="page" error={listView.error} action={T("pages.Planning.loadPlanning")}
        onRetry={listView.retry} retrying={listView.isFetching} />
    );
  }

  return (
    <div className="flex h-full flex-col gap-3" data-testid="planning-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-foreground">{T("pages.Planning.planning")}</h1>
      </div>

      <AdvanceRequestsBanner
        items={advanceRequests}
        busy={advanceDecisionMutation.isPending}
        onAccept={(publication) => advanceDecisionMutation.mutate({ publication, accept: true })}
        onDecline={(publication) => advanceDecisionMutation.mutate({ publication, accept: false })}
      />

      {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}

      {/* min-w-0/max-w-full let the tab strip shrink inside the page's flex-col
          column instead of forcing the whole page wider (MON-2211-5); the
          strip itself scrolls horizontally rather than overflowing the page
          if a locale's tab labels ever outgrow 320px. */}
      <Tabs value={view} onValueChange={(value) => setView(value as typeof view)} className="min-w-0 max-w-full">
        <div className="max-w-full overflow-x-auto">
          <TabsList>
            <TabsTrigger value="sections">{T("pages.Planning.viewSections")}</TabsTrigger>
            <TabsTrigger value="timeline">{T("pages.Planning.viewTimeline")}</TabsTrigger>
            <TabsTrigger value="calendar">{T("pages.Planning.viewCalendar")}</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="sections" className="flex flex-col gap-4">
          <PlanningSectionsView
            awaitingDate={awaitingDate}
            scheduled={scheduled}
            dueOrLate={dueOrLate}
            published={published}
            cancelled={cancelled}
            checkedIds={checkedIds}
            onToggleCheck={(id, value) => {
              setCheckedIds((previous) => {
                const next = new Set(previous);
                if (value) next.add(id); else next.delete(id);
                return next;
              });
            }}
            proposalBusy={planMutation.isPending || cancellationMutation.isPending || bulkConfirmMutation.isPending}
            onCancel={cancel}
            onConfirm={(publication, scheduledAtIso) => planMutation.mutate({ publication, scheduledAtIso })}
            checkedProposals={checkedProposals}
            bulkBusy={bulkConfirmMutation.isPending}
            onConfirmSelection={() => bulkConfirmMutation.mutate(checkedProposals)}
            scheduleBusy={scheduleMutation.isPending}
            onSchedule={(publication, scheduledAtIso) => scheduleMutation.mutate({ publication, scheduledAt: scheduledAtIso })}
            cancelBusy={cancellationMutation.isPending}
            onRestore={(publication) => cancellationMutation.mutate({ publication, restore: true })}
          />
        </TabsContent>

        <TabsContent value="timeline">
          <PublicationsTimeline
            publications={publications}
            busy={scheduleMutation.isPending}
            onSchedule={(publication, scheduledAt) => scheduleMutation.mutate({ publication, scheduledAt })}
          />
        </TabsContent>

        <TabsContent value="calendar">
          <PublicationsCalendar
            publications={publications}
            busy={scheduleMutation.isPending}
            onSchedule={(publication, scheduledAt) => scheduleMutation.mutate({ publication, scheduledAt })}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
