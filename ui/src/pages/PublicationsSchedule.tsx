import { useMemo, useState } from "react";
import type { ContentStageStatus } from "@paperclipai/shared";
import { i18n, t as T } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { Calendar as CalendarIcon } from "lucide-react";
import {
  isMissedSchedule,
  isPublicationProvenPublished,
  publicationText,
  scheduledPublications,
  type Publication,
} from "@/api/publications";
import { statusBadgeVariant, statusLabel, typeLabel } from "./Publications";

/**
 * Fil chronologique + calendrier des publications validées et datées
 * (MON-1789, plan of MON-1545, follow-up of MON-1650's backend). Both views
 * read the same `publications` list the parent page already fetched (ticket
 * acceptance criterion: fil and calendrier show the same publications), and
 * never redefine the pipeline guard in packages/shared/src/microvac/publication-content-stages.ts
 * — `scheduledPublications`/`isMissedSchedule`/`isPublicationProvenPublished`
 * only read already-server-derived fields.
 */

/**
 * Planification is a company-wide schedule, not a per-visitor one: every date shown or typed
 * is explicit Europe/Paris wall-clock time (DST included), never the browser's local zone
 * (ticket MON-2118 acceptance criterion). This avoids depending on a timezone library: the
 * platform's own Intl.DateTimeFormat already carries the IANA tz database.
 */
const PLANNING_TIME_ZONE = "Europe/Paris";

function parisOffsetMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PLANNING_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - date.getTime()) / 60000;
}

/** ISO datetime -> value an <input type="datetime-local"> accepts, as Europe/Paris wall-clock time. */
export function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  const offsetMinutes = parisOffsetMinutes(date);
  const paris = new Date(date.getTime() + offsetMinutes * 60000);
  return paris.toISOString().slice(0, 16);
}

/** <input type="datetime-local"> value (interpreted as Europe/Paris wall-clock time) -> ISO datetime for the API. */
export function fromDatetimeLocalValue(value: string): string {
  const guessUtcMs = Date.parse(`${value}:00Z`);
  // Two passes: the offset at the guessed instant can itself cross a DST boundary when the
  // local value falls right around a spring-forward/fall-back transition.
  const firstOffset = parisOffsetMinutes(new Date(guessUtcMs));
  const refinedOffset = parisOffsetMinutes(new Date(guessUtcMs - firstOffset * 60000));
  return new Date(guessUtcMs - refinedOffset * 60000).toISOString();
}

/** Date and time in the language of the app, always Europe/Paris: the browser's own format can swap day/month and zone. */
export function formatPublicationDate(iso: string): string {
  return new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: PLANNING_TIME_ZONE,
  }).format(new Date(iso));
}

/** Outcome badge for a dated publication: never "publiée" without a proof link (ticket acceptance criterion). */
function ScheduleOutcomeBadge({ publication }: { publication: Publication }) {
  const missed = isMissedSchedule(publication);
  const displayStatus: ContentStageStatus =
    publication.status === "published" && !isPublicationProvenPublished(publication) ? "to_verify" : publication.status;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={statusBadgeVariant(displayStatus)}>{statusLabel(displayStatus)}</Badge>
      {missed ? (
        <Badge variant="outline" className="border-amber-500 text-amber-600 dark:text-amber-400">
          {T("pages.Publications.missedDeadline")}
        </Badge>
      ) : null}
    </div>
  );
}

function ScheduleDateForm({
  publication,
  busy,
  onSubmit,
  onCancel,
}: {
  publication: Publication;
  busy: boolean;
  onSubmit: (scheduledAtIso: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(() => toDatetimeLocalValue(publication.scheduledAt ?? new Date().toISOString()));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="datetime-local"
        aria-label={T("pages.Publications.scheduledDate")}
        value={value}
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

export interface PublicationsScheduleViewProps {
  publications: readonly Publication[];
  busy: boolean;
  onSchedule: (publication: Publication, scheduledAtIso: string) => void;
}

export function PublicationsTimeline({ publications, busy, onSchedule }: PublicationsScheduleViewProps) {
  const dated = useMemo(() => scheduledPublications(publications), [publications]);
  const [editingId, setEditingId] = useState<string | null>(null);

  if (dated.length === 0) {
    return <EmptyState icon={CalendarIcon} message={T("pages.Publications.noScheduledPublicationsYet")} />;
  }

  return (
    <ul className="flex flex-col gap-2" data-testid="publications-timeline">
      {dated.map((publication) => (
        <li key={publication.id} className="rounded-md border border-border p-3" data-testid="publications-timeline-row">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground">{formatPublicationDate(publication.scheduledAt!)}</span>
              <Badge variant="outline">{typeLabel(publication.type)}</Badge>
              <ScheduleOutcomeBadge publication={publication} />
            </div>
            {editingId !== publication.id ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditingId(publication.id)}>
                {T("pages.Publications.changeDate")}
              </Button>
            ) : null}
          </div>
          <p className="mt-1.5 truncate text-sm text-muted-foreground">
            {publicationText(publication.content) || T("pages.Publications.noTextContent")}
          </p>
          {editingId === publication.id ? (
            <div className="mt-2">
              <ScheduleDateForm
                publication={publication}
                busy={busy}
                onCancel={() => setEditingId(null)}
                onSubmit={(iso) => { onSchedule(publication, iso); setEditingId(null); }}
              />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function PublicationsCalendar({ publications, busy, onSchedule }: PublicationsScheduleViewProps) {
  const dated = useMemo(() => scheduledPublications(publications), [publications]);
  const [monthCursor, setMonthCursor] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const map = new Map<string, Publication[]>();
    for (const publication of dated) {
      const key = dayKey(publication.scheduledAt!);
      const bucket = map.get(key);
      if (bucket) bucket.push(publication); else map.set(key, [publication]);
    }
    return map;
  }, [dated]);

  const selected = dated.find((item) => item.id === selectedId) ?? null;

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  // Monday-first grid: convert JS's Sunday-first getDay() (0-6) to a 0-6 Monday-first offset.
  const leadingBlanks = (firstOfMonth.getDay() + 6) % 7;
  const cells: (number | null)[] = [...Array(leadingBlanks).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  if (dated.length === 0) {
    return <EmptyState icon={CalendarIcon} message={T("pages.Publications.noScheduledPublicationsYet")} />;
  }

  return (
    <div className="flex h-full flex-col gap-3" data-testid="publications-calendar">
      {/* flex-wrap: "Previous month"/"Next month" + the month label can exceed
          320px combined (MON-2211-5); wrapping keeps the row inside the page
          instead of forcing a horizontal scrollbar. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => setMonthCursor(new Date(year, month - 1, 1))}>
          {T("pages.Publications.previousMonth")}
        </Button>
        <span className="text-sm font-medium text-foreground">
          {monthCursor.toLocaleDateString(i18n.language, { month: "long", year: "numeric" })}
        </span>
        <Button size="sm" variant="outline" onClick={() => setMonthCursor(new Date(year, month + 1, 1))}>
          {T("pages.Publications.nextMonth")}
        </Button>
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, index) => {
          if (day === null) return <div key={`blank-${index}`} />;
          const key = `${year}-${month}-${day}`;
          const items = byDay.get(key) ?? [];
          return (
            <div key={key} className="min-h-20 rounded-md border border-border p-1" data-testid="publications-calendar-day">
              <div className="text-xs text-muted-foreground">{day}</div>
              <div className="mt-1 flex flex-col gap-1">
                {items.map((publication) => (
                  <button
                    key={publication.id}
                    type="button"
                    onClick={() => setSelectedId(publication.id)}
                    className={`truncate rounded px-1 py-0.5 text-left text-xs ${publication.id === selectedId ? "bg-accent" : "hover:bg-accent/50"} ${isMissedSchedule(publication) ? "border border-amber-500" : ""}`}
                    data-testid="publications-calendar-entry"
                  >
                    {publicationText(publication.content) || typeLabel(publication.type)}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {selected ? (
        <div className="rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{typeLabel(selected.type)}</Badge>
            <ScheduleOutcomeBadge publication={selected} />
            <span className="text-sm text-foreground">{formatPublicationDate(selected.scheduledAt!)}</span>
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {publicationText(selected.content) || T("pages.Publications.noTextContent")}
          </p>
          <div className="mt-2">
            <ScheduleDateForm
              publication={selected}
              busy={busy}
              onCancel={() => setSelectedId(null)}
              onSubmit={(iso) => onSchedule(selected, iso)}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
