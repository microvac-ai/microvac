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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { publicationsApi, publicationStoryboard, publicationText, type Publication } from "@/api/publications";
import {
  PublicationsCalendar,
  PublicationsTimeline,
  formatPublicationDate,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "./PublicationsSchedule";
import { PublicationMediaPreview, statusBadgeVariant, statusLabel, typeLabel } from "./Publications";

/**
 * Planification (MON-2118, slice A of MON-2100 tranche 3/3): a dedicated
 * board view of the same publications data Publications.tsx already fetches
 * (`queryKeys.publications.list`, one cache entry, no duplicate source of
 * truth), split into sections by where each publication stands in the send
 * pipeline (ADR 0042). The fil/calendrier move here from Publications (no
 * longer shown as tabs there) because both are about *when* something
 * sends, not about reviewing its content.
 *
 * Slice B includes advance requests and the connector-less publication flow.
 * Postpone/advance actions and explicit Europe/Paris display remain deferred.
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

function PlanningRow({
  publication,
  tone,
  testId,
  children,
}: {
  publication: Publication;
  tone?: "due";
  testId: string;
  children?: React.ReactNode;
}) {
  return (
    <li
      key={publication.id}
      className={`flex flex-wrap items-center gap-2 rounded-md border p-3 ${tone === "due" ? "border-amber-500" : "border-border"}`}
      data-testid={testId}
    >
      <Badge variant="outline">{typeLabel(publication.type)}</Badge>
      {children}
      <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{publicationText(publication.content) || T("pages.Publications.noTextContent")}</p>
    </li>
  );
}

function AdvanceRequestRow({
  publication,
  busy,
  onAccept,
  onDecline,
}: {
  publication: Publication;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500 p-3" data-testid="planning-advance-row">
      <Badge variant="outline">{typeLabel(publication.type)}</Badge>
      <span className="text-sm text-foreground">{T("pages.Planning.currentlyScheduledValue", { value: formatPublicationDate(publication.scheduledAt!) })}</span>
      <span className="text-sm font-medium text-amber-600 dark:text-amber-400">
        {T("pages.Planning.requestedDateValue", { value: formatPublicationDate(publication.requestedScheduledAt!) })}
      </span>
      <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{publicationText(publication.content) || T("pages.Publications.noTextContent")}</p>
      <Button size="sm" disabled={busy} onClick={onAccept}>{T("pages.Planning.acceptAdvance")}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onDecline}>{T("pages.Planning.declineAdvance")}</Button>
    </li>
  );
}

/** Head-of-page banner (MON-2211, slice B.2): pending advance requests, gone the moment one is decided or expires. */
function AdvanceRequestsBanner({
  items,
  busy,
  onAccept,
  onDecline,
}: {
  items: readonly Publication[];
  busy: boolean;
  onAccept: (publication: Publication) => void;
  onDecline: (publication: Publication) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section data-testid="planning-advance-banner" className="space-y-2 rounded-md border border-amber-500 bg-amber-500/5 p-3">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionAdvanceRequests")}</h2>
      <ul className="flex flex-col gap-2">
        {items.map((publication) => (
          <AdvanceRequestRow
            key={publication.id}
            publication={publication}
            busy={busy}
            onAccept={() => onAccept(publication)}
            onDecline={() => onDecline(publication)}
          />
        ))}
      </ul>
    </section>
  );
}

function AwaitingDateRow({
  publication,
  checked,
  onToggleCheck,
  busy,
  onConfirm,
  onCancel,
}: {
  publication: Publication;
  checked: boolean;
  onToggleCheck: (value: boolean) => void;
  busy: boolean;
  onConfirm: (scheduledAtIso: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(() => toDatetimeLocalValue(publication.proposedAt ?? new Date().toISOString()));
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3" data-testid="planning-awaiting-row">
      <Checkbox
        checked={checked}
        onCheckedChange={(next) => onToggleCheck(next === true)}
        disabled={!publication.proposedAt}
        aria-label={T("pages.Planning.selectThisProposal")}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{typeLabel(publication.type)}</Badge>
          {publication.proposedAt ? (
            <Badge variant="secondary">{T("pages.Planning.proposedDateValue", { value: formatPublicationDate(publication.proposedAt) })}</Badge>
          ) : (
            <span className="text-xs text-muted-foreground">{T("pages.Planning.noDateProposedYet")}</span>
          )}
        </div>
        <p className="truncate text-sm text-foreground">{publicationText(publication.content) || T("pages.Publications.noTextContent")}</p>
      </div>
      <input
        type="datetime-local"
        aria-label={T("pages.Publications.scheduledDate")}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      />
      <Button size="sm" disabled={busy || !value} onClick={() => onConfirm(fromDatetimeLocalValue(value))}>
        {T("pages.Planning.confirmDate")}
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>{T("pages.Planning.cancelPublication")}</Button>
    </li>
  );
}

function AwaitingDateSection({
  items,
  checkedIds,
  onToggleCheck,
  busy,
  onConfirm,
  checkedProposals,
  bulkBusy,
  onConfirmSelection,
  onCancel,
}: {
  items: readonly Publication[];
  checkedIds: Set<string>;
  onToggleCheck: (id: string, value: boolean) => void;
  busy: boolean;
  onConfirm: (publication: Publication, scheduledAtIso: string) => void;
  checkedProposals: Publication[];
  bulkBusy: boolean;
  onConfirmSelection: () => void;
  onCancel: (publication: Publication) => void;
}) {
  return (
    <section data-testid="planning-section-awaiting-date" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionAwaitingDate")}</h2>
        {checkedProposals.length > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{T("pages.Planning.valueSelected", { value: checkedProposals.length })}</span>
            <Button size="sm" disabled={bulkBusy} onClick={onConfirmSelection}>{T("pages.Planning.confirmTheSelection")}</Button>
          </div>
        ) : null}
      </div>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.noContentAwaitingADate")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <AwaitingDateRow
              key={publication.id}
              publication={publication}
              checked={checkedIds.has(publication.id)}
              onToggleCheck={(value) => onToggleCheck(publication.id, value)}
              busy={busy}
              onConfirm={(scheduledAtIso) => onConfirm(publication, scheduledAtIso)}
              onCancel={() => onCancel(publication)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ScheduledSection({ items, busy, onCancel }: { items: readonly Publication[]; busy: boolean; onCancel: (item: Publication) => void }) {
  return (
    <section data-testid="planning-section-scheduled" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionScheduled")}</h2>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingScheduled")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <PlanningRow key={publication.id} publication={publication} testId="planning-scheduled-row">
              <span className="text-sm text-foreground">{formatPublicationDate(publication.scheduledAt!)}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onCancel(publication)}>{T("pages.Planning.cancelPublication")}</Button>
            </PlanningRow>
          ))}
        </ul>
      )}
    </section>
  );
}

function ManualPublication({ publication, companyId, invalidateList }: { publication: Publication; companyId: string; invalidateList: () => void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const outcome = useMutation({
    mutationFn: () => publicationsApi.recordOutcome(companyId, publication.id, publication.version, "published", link),
    onSuccess: () => { setError(null); invalidateList(); },
    onError: (err: unknown) => {
      const body = err && typeof err === "object" && "body" in err ? err.body : null;
      const details = body && typeof body === "object" && "details" in body ? body.details : null;
      const invalidLink = Array.isArray(details) && details.some((issue) => Array.isArray(issue?.path) && issue.path[0] === "link");
      setError(invalidLink ? T("pages.Planning.invalidPublishedLink") : describeError(err, { action: T("pages.Planning.recordPublished") }).body);
      if (classifyError(err) === "conflict") invalidateList();
    },
  });
  const text = publicationText(publication.content);
  return (
    <div className="w-full min-w-0 space-y-2">
      <Badge variant="secondary">{T("pages.Planning.toPublish")}</Badge>
      <p className="whitespace-pre-wrap break-words text-sm">{text}</p>
      <Button size="sm" variant="outline" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setError(null); }
        catch { setError(T("pages.Planning.copyFailed")); }
      }}>{copied ? T("pages.Planning.copied") : T("pages.Planning.copyText")}</Button>
      <div className="flex flex-wrap gap-2">
        <input aria-label={T("pages.Planning.publishedLink")} value={link} onChange={(event) => setLink(event.target.value)} className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground" />
        <Button size="sm" disabled={outcome.isPending || !link.trim()} onClick={() => outcome.mutate()}>{T("pages.Planning.recordPublished")}</Button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function DueOrLateSection({ items, busy, onCancel, companyId, invalidateList }: { items: readonly Publication[]; busy: boolean; onCancel: (item: Publication) => void; companyId: string; invalidateList: () => void }) {
  return (
    <section data-testid="planning-section-due-or-late" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionDueOrLate")}</h2>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingDueOrLate")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <PlanningRow key={publication.id} publication={publication} tone="due" testId="planning-due-row">
              <span className="text-sm font-medium text-amber-600 dark:text-amber-400">{formatPublicationDate(publication.scheduledAt!)}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onCancel(publication)}>{T("pages.Planning.cancelPublication")}</Button>
              {(publication.type === "linkedin_text" || publication.type === "linkedin_text_media") && new Date(publication.scheduledAt!).getTime() <= Date.now() ? (
                <ManualPublication publication={publication} companyId={companyId} invalidateList={invalidateList} />
              ) : null}
            </PlanningRow>
          ))}
        </ul>
      )}
    </section>
  );
}

function PublishedSection({ items }: { items: readonly Publication[] }) {
  return (
    <section data-testid="planning-section-published" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionPublished")}</h2>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingPublishedYet")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <PlanningRow key={publication.id} publication={publication} testId="planning-published-row">
              <Badge variant={statusBadgeVariant(publication.status)}>{statusLabel(publication.status)}</Badge>
            </PlanningRow>
          ))}
        </ul>
      )}
    </section>
  );
}

function CancelledSection({ items, busy, onRestore }: { items: readonly Publication[]; busy: boolean; onRestore: (item: Publication) => void }) {
  return (
    <section data-testid="planning-section-cancelled" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionCancelled")}</h2>
      {items.length === 0 ? <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingCancelled")} /> : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-2 rounded-md border border-border p-3">
              <Badge variant="outline">{typeLabel(item.type)}</Badge>
              <div className="min-w-0 flex-1 space-y-2 whitespace-pre-wrap break-words text-sm">
                <p>{publicationText(item.content) || publicationStoryboard(item.content).join("\n") || T("pages.Publications.noTextContent")}</p>
                <PublicationMediaPreview content={item.content} />
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onRestore(item)}>{T("pages.Planning.restore")}</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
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

export function Planning() {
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
  const { awaitingDate, advanceRequests, scheduled, dueOrLate, published, cancelled } = usePlanningSections(publications);
  const cancel = (publication: Publication) => cancellationMutation.mutate({ publication, restore: false });
  const checkedProposals = awaitingDate.filter((item) => checkedIds.has(item.id) && item.proposedAt !== null);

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

      <Tabs value={view} onValueChange={(value) => setView(value as typeof view)}>
        <TabsList>
          <TabsTrigger value="sections">{T("pages.Planning.viewSections")}</TabsTrigger>
          <TabsTrigger value="timeline">{T("pages.Planning.viewTimeline")}</TabsTrigger>
          <TabsTrigger value="calendar">{T("pages.Planning.viewCalendar")}</TabsTrigger>
        </TabsList>

        <TabsContent value="sections" className="flex flex-col gap-4">
          <AwaitingDateSection
            items={awaitingDate}
            checkedIds={checkedIds}
            onToggleCheck={(id, value) => {
              setCheckedIds((previous) => {
                const next = new Set(previous);
                if (value) next.add(id); else next.delete(id);
                return next;
              });
            }}
            busy={planMutation.isPending || cancellationMutation.isPending || bulkConfirmMutation.isPending}
            onCancel={cancel}
            onConfirm={(publication, scheduledAtIso) => planMutation.mutate({ publication, scheduledAtIso })}
            checkedProposals={checkedProposals}
            bulkBusy={bulkConfirmMutation.isPending}
            onConfirmSelection={() => bulkConfirmMutation.mutate(checkedProposals)}
          />
          <ScheduledSection items={scheduled} busy={cancellationMutation.isPending} onCancel={cancel} />
          <DueOrLateSection items={dueOrLate} busy={cancellationMutation.isPending} onCancel={cancel} companyId={selectedCompanyId} invalidateList={invalidateList} />
          <PublishedSection items={published} />
          <CancelledSection items={cancelled} busy={cancellationMutation.isPending} onRestore={(publication) => cancellationMutation.mutate({ publication, restore: true })} />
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
