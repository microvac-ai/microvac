import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { t as T } from "@/i18n";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { classifyError, describeError } from "@/api/errors";
import { publicationsApi, publicationStoryboard, publicationText, type Publication } from "@/api/publications";
import { formatPublicationDate, fromDatetimeLocalValue, toDatetimeLocalValue } from "./PublicationsSchedule";
import { PublicationMediaPreview, statusBadgeVariant, statusLabel, typeLabel } from "./Publications";

/**
 * Presentational rows and sections for the Planification page (split out of
 * Planning.tsx, MON-2221, to keep that file under the 500-line lint limit).
 * All state here is purely local UI state (an open date-edit form, a
 * datetime-local input value); every mutation is owned by the caller in
 * Planning.tsx so there is one source of truth for the publications list.
 */

function PlanningRow({
  publication,
  tone,
  testId,
  children,
}: {
  publication: Publication;
  tone?: "due";
  testId: string;
  children?: ReactNode;
}) {
  return (
    <li
      key={publication.id}
      className={`flex flex-wrap items-center gap-2 rounded-md border p-3 ${tone === "due" ? "border-amber-500" : "border-border"}`}
      data-testid={testId}
    >
      <Badge variant="outline">{typeLabel(publication.type)}</Badge>
      {children}
      <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {publicationText(publication.content) || T("pages.Publications.noTextContent")}
      </p>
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
      <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {publicationText(publication.content) || T("pages.Publications.noTextContent")}
      </p>
      <Button size="sm" disabled={busy} onClick={onAccept}>{T("pages.Planning.acceptAdvance")}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onDecline}>{T("pages.Planning.declineAdvance")}</Button>
    </li>
  );
}

/** Head-of-page banner (MON-2211, slice B.2): pending advance requests, gone the moment one is decided or expires. */
export function AdvanceRequestsBanner({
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

export function AwaitingDateSection({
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

/**
 * Postpone/advance a scheduled send's date (MON-2211-3, slice B.3), reusing
 * PublicationsSchedule.tsx's `ScheduleDateForm` layout. The server (PATCH
 * /schedule, MON-2117/port.ts `setScheduledDate`) is the only place that
 * enforces who may do what: an agent's earlier date becomes a pending
 * advance request (the banner above decides it), while a human's — the only
 * actor the board ever sends this request as (`isHuman: req.actor.type ===
 * "board"`) — applies directly in either direction. `min`/`max` on the input
 * are a UX hint for which direction this button means, not a server rule.
 */
function ScheduleAdjustForm({
  publication,
  mode,
  busy,
  onSubmit,
  onCancel,
}: {
  publication: Publication;
  mode: "postpone" | "advance";
  busy: boolean;
  onSubmit: (scheduledAtIso: string) => void;
  onCancel: () => void;
}) {
  const currentLocal = toDatetimeLocalValue(publication.scheduledAt!);
  const [value, setValue] = useState(currentLocal);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="datetime-local"
        aria-label={T(mode === "postpone" ? "pages.Planning.postponeDate" : "pages.Planning.advanceDate")}
        value={value}
        min={mode === "postpone" ? currentLocal : undefined}
        max={mode === "advance" ? currentLocal : undefined}
        onChange={(event) => setValue(event.target.value)}
        className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      />
      <Button size="sm" disabled={busy || !value} onClick={() => onSubmit(fromDatetimeLocalValue(value))}>
        {T("pages.Publications.saveDate")}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
    </div>
  );
}

function ScheduledPublicationRow({
  publication,
  tone,
  testId,
  scheduleBusy,
  cancelBusy,
  onSchedule,
  onCancel,
  companyId,
  invalidateList,
}: {
  publication: Publication;
  tone?: "due";
  testId: string;
  scheduleBusy: boolean;
  cancelBusy: boolean;
  onSchedule: (scheduledAtIso: string) => void;
  onCancel: () => void;
  companyId?: string;
  invalidateList?: () => void;
}) {
  const [editing, setEditing] = useState<"postpone" | "advance" | null>(null);
  // Connector-less channel (MON-2211, slice B.4): LinkedIn has no publishing
  // connector, so a due-or-late LinkedIn send waits on a human to copy the
  // text, publish it by hand, and paste the resulting link back.
  const showManualPublication =
    tone === "due" &&
    (publication.type === "linkedin_text" || publication.type === "linkedin_text_media") &&
    publication.scheduledAt !== null &&
    new Date(publication.scheduledAt).getTime() <= Date.now() &&
    companyId !== undefined &&
    invalidateList !== undefined;
  return (
    <li
      className={`flex flex-wrap items-center gap-2 rounded-md border p-3 ${tone === "due" ? "border-amber-500" : "border-border"}`}
      data-testid={testId}
    >
      <Badge variant="outline">{typeLabel(publication.type)}</Badge>
      <span className={tone === "due" ? "text-sm font-medium text-amber-600 dark:text-amber-400" : "text-sm text-foreground"}>
        {formatPublicationDate(publication.scheduledAt!)}
      </span>
      <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {publicationText(publication.content) || T("pages.Publications.noTextContent")}
      </p>
      {editing ? (
        <ScheduleAdjustForm
          publication={publication}
          mode={editing}
          busy={scheduleBusy}
          onSubmit={(scheduledAtIso) => { onSchedule(scheduledAtIso); setEditing(null); }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <>
          <Button size="sm" variant="outline" disabled={scheduleBusy || cancelBusy} onClick={() => setEditing("postpone")}>
            {T("pages.Planning.postponeDate")}
          </Button>
          <Button size="sm" variant="outline" disabled={scheduleBusy || cancelBusy} onClick={() => setEditing("advance")}>
            {T("pages.Planning.advanceDate")}
          </Button>
          <Button size="sm" variant="outline" disabled={cancelBusy} onClick={onCancel}>{T("pages.Planning.cancelPublication")}</Button>
        </>
      )}
      {showManualPublication ? (
        <ManualPublication publication={publication} companyId={companyId!} invalidateList={invalidateList!} />
      ) : null}
    </li>
  );
}

/**
 * The connector-less LinkedIn channel (MON-2211, slice B.4): "to publish"
 * status with a copy-text button and a field to paste the published link
 * back; an invalid link re-surfaces the server's own validation error
 * (MON-2117) instead of a generic one.
 */
function ManualPublication({
  publication,
  companyId,
  invalidateList,
}: {
  publication: Publication;
  companyId: string;
  invalidateList: () => void;
}) {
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

export function ScheduledSection({
  items,
  busy,
  scheduleBusy,
  onSchedule,
  onCancel,
}: {
  items: readonly Publication[];
  busy: boolean;
  scheduleBusy: boolean;
  onSchedule: (publication: Publication, scheduledAtIso: string) => void;
  onCancel: (item: Publication) => void;
}) {
  return (
    <section data-testid="planning-section-scheduled" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionScheduled")}</h2>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingScheduled")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <ScheduledPublicationRow
              key={publication.id}
              publication={publication}
              testId="planning-scheduled-row"
              scheduleBusy={scheduleBusy}
              cancelBusy={busy}
              onSchedule={(scheduledAtIso) => onSchedule(publication, scheduledAtIso)}
              onCancel={() => onCancel(publication)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function DueOrLateSection({
  items,
  busy,
  scheduleBusy,
  onSchedule,
  onCancel,
  companyId,
  invalidateList,
}: {
  items: readonly Publication[];
  busy: boolean;
  scheduleBusy: boolean;
  onSchedule: (publication: Publication, scheduledAtIso: string) => void;
  onCancel: (item: Publication) => void;
  companyId: string;
  invalidateList: () => void;
}) {
  return (
    <section data-testid="planning-section-due-or-late" className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{T("pages.Planning.sectionDueOrLate")}</h2>
      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} message={T("pages.Planning.nothingDueOrLate")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((publication) => (
            <ScheduledPublicationRow
              key={publication.id}
              publication={publication}
              tone="due"
              testId="planning-due-row"
              scheduleBusy={scheduleBusy}
              cancelBusy={busy}
              onSchedule={(scheduledAtIso) => onSchedule(publication, scheduledAtIso)}
              onCancel={() => onCancel(publication)}
              companyId={companyId}
              invalidateList={invalidateList}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function PublishedSection({ items }: { items: readonly Publication[] }) {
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

export function CancelledSection({ items, busy, onRestore }: { items: readonly Publication[]; busy: boolean; onRestore: (item: Publication) => void }) {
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

/** Sections tab body (MON-2221): grouped here to keep `Planning()` itself under the function-size lint limit. */
export function PlanningSectionsView({
  awaitingDate,
  scheduled,
  dueOrLate,
  published,
  cancelled,
  checkedIds,
  onToggleCheck,
  proposalBusy,
  onCancel,
  onConfirm,
  checkedProposals,
  bulkBusy,
  onConfirmSelection,
  scheduleBusy,
  onSchedule,
  cancelBusy,
  onRestore,
  companyId,
  invalidateList,
}: {
  awaitingDate: readonly Publication[];
  scheduled: readonly Publication[];
  dueOrLate: readonly Publication[];
  published: readonly Publication[];
  cancelled: readonly Publication[];
  checkedIds: Set<string>;
  onToggleCheck: (id: string, value: boolean) => void;
  proposalBusy: boolean;
  onCancel: (publication: Publication) => void;
  onConfirm: (publication: Publication, scheduledAtIso: string) => void;
  checkedProposals: Publication[];
  bulkBusy: boolean;
  onConfirmSelection: () => void;
  scheduleBusy: boolean;
  onSchedule: (publication: Publication, scheduledAtIso: string) => void;
  cancelBusy: boolean;
  onRestore: (publication: Publication) => void;
  companyId: string;
  invalidateList: () => void;
}) {
  return (
    <>
      <AwaitingDateSection
        items={awaitingDate}
        checkedIds={checkedIds}
        onToggleCheck={onToggleCheck}
        busy={proposalBusy}
        onCancel={onCancel}
        onConfirm={onConfirm}
        checkedProposals={checkedProposals}
        bulkBusy={bulkBusy}
        onConfirmSelection={onConfirmSelection}
      />
      <ScheduledSection items={scheduled} busy={cancelBusy} scheduleBusy={scheduleBusy} onSchedule={onSchedule} onCancel={onCancel} />
      <DueOrLateSection
        items={dueOrLate}
        busy={cancelBusy}
        scheduleBusy={scheduleBusy}
        onSchedule={onSchedule}
        onCancel={onCancel}
        companyId={companyId}
        invalidateList={invalidateList}
      />
      <PublishedSection items={published} />
      <CancelledSection items={cancelled} busy={cancelBusy} onRestore={onRestore} />
    </>
  );
}
