import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  cn,
  CompanyChip,
  decisions,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Link,
  MarkdownBody,
  queryKeys,
  relativeTime,
  useQueryClient,
  useLocation,
  useSearchParams,
  useSelectedCompany,
  useToast,
  useViewerId,
} from "@microvac/ui";
import { useQuestionFold } from "./fold.js";
import { useT } from "./i18n.js";
import { decisionShortcut, isTouchDevice, KBD_HINT_ATTRIBUTE, answerOptions, markKeyHints, sendButton, SHORTCUT_HELP } from "./keyboard.js";
import {
  DECISION_CATEGORIES,
  DECISION_EFFORTS,
  decisionEffort,
  effortLabel,
  type DecisionEffort,
  categoryLabel,
  decisionCategory,
  type DecisionCategory,
  DECISION_GROUPINGS,
  DECISION_SORTS,
  decisionAgentName,
  decisionAskedAt,
  decisionTypeLabel,
  availableGroupings,
  DEFAULT_GROUPING,
  DEFAULT_SORT,
  displayOrder,
  groupDecisions,
  groupingLabel,
  nextOpenKey,
  parseCardParam,
  snoozePresets,
  type DecisionGrouping,
  type DecisionSort,
  type NativeDecision,
} from "./model.js";
import { GROUPING_STORAGE_KEY, SORT_STORAGE_KEY, useStoredChoice } from "./preferences.js";
import { useDecisionSubjects } from "./useDecisionSubjects.js";
import { useNativeDecisions } from "./useNativeDecisions.js";

/** Key hints on the upstream controls; the host's CSS does not know this attribute. */
const KEY_HINT_CSS = `
[${KBD_HINT_ATTRIBUTE}] { position: relative; }
[${KBD_HINT_ATTRIBUTE}]::after {
  content: attr(${KBD_HINT_ATTRIBUTE});
  margin-inline-start: 0.375rem;
  padding: 0 0.25rem;
  border: 1px solid var(--border);
  border-radius: 0.25rem;
  font: 500 0.625rem/1rem ui-monospace, monospace;
  color: var(--muted-foreground);
}
`;

function cardSelector(key: string) {
  return `[data-decision-key="${CSS.escape(key)}"]`;
}

/** The Microvac Decisions page: one answer-first list, grouped, with an answer session and a keyboard. */
export function DecisionsPage() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const { pathname } = useLocation();
  const allCompanies = pathname.startsWith("/ALL-COMPANIES/");
  if (!companyId && !allCompanies) return <p className="p-4 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;
  return <DecisionsList companyId={companyId ?? ""} allCompanies={allCompanies} />;
}

function DecisionsList({ companyId, allCompanies }: { companyId: string; allCompanies: boolean }) {
  const t = useT();
  const viewerId = useViewerId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const feed = useNativeDecisions(companyId || null, allCompanies);
  const { subjects, isLoading: subjectsLoading, error: subjectsError } = useDecisionSubjects(feed.open, companyId);
  const state = { ...feed, isLoading: feed.isLoading || subjectsLoading };
  const [chosenGrouping, setGrouping] = useStoredChoice<DecisionGrouping>(GROUPING_STORAGE_KEY, DECISION_GROUPINGS, DEFAULT_GROUPING);
  const groupings = availableGroupings(subjects);
  const grouping = groupings.includes(chosenGrouping) ? chosenGrouping : "project";
  const [sort, setSort] = useStoredChoice<DecisionSort>(SORT_STORAGE_KEY, DECISION_SORTS, DEFAULT_SORT);
  const [category, setCategory] = useState<DecisionCategory | "">("");
  const [efforts, setEfforts] = useState<DecisionEffort[]>([]);
  const filtered = useMemo(() => state.open.filter((decision) => (!category || decisionCategory(decision.item) === category) && (!efforts.length || efforts.includes(decisionEffort(decision.item)))), [state.open, category, efforts]);
  const filteredSnoozed = useMemo(() => state.snoozed.filter((decision) => (!category || decisionCategory(decision.item) === category) && (!efforts.length || efforts.includes(decisionEffort(decision.item)))), [state.snoozed, category, efforts]);
  const groups = useMemo(() => groupDecisions(filtered, grouping, sort, subjects ?? undefined), [filtered, grouping, sort, subjects]);
  const keys = useMemo(() => displayOrder(groups).map((decision) => decision.key), [groups]);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const [snoozeMenuKey, setSnoozeMenuKey] = useState<string | null>(null);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const touch = useMemo(() => isTouchDevice(), []);
  const rootRef = useRef<HTMLDivElement>(null);

  // Answer session: the answered card leaves the list, the next one opens in place.
  const previousKeys = useRef<string[]>([]);
  const started = useRef(false);
  useEffect(() => {
    if (state.isLoading) return;
    const previous = previousKeys.current;
    previousKeys.current = keys;
    // Answered or snoozed: it left the list it was open in.
    if (openKey && previous.includes(openKey) && !keys.includes(openKey)) {
      setOpenKey(nextOpenKey(previous, openKey, keys));
    } else if (!started.current && !openKey && !searchParams.get("card")) {
      setOpenKey(keys[0] ?? null);
    }
    started.current = true;
  }, [keys, state.isLoading, openKey, searchParams]);

  // A push notification opens `?card=<kind>:<id>`; the card may have been answered meanwhile.
  const cardParam = searchParams.get("card");
  useEffect(() => {
    if (!cardParam || state.isLoading) return;
    const parsed = parseCardParam(cardParam);
    const scoped = parsed && !allCompanies ? `${companyId}:${parsed}` : null;
    if ((category || efforts.length) && [...state.open, ...state.snoozed].some((decision) => decision.key === parsed || decision.key === scoped)) {
      setCategory("");
      setEfforts([]);
      return;
    }
    const wanted = scoped && [...keys, ...state.snoozed.map((decision) => decision.key)].includes(scoped) ? scoped : parsed;
    if (wanted && keys.includes(wanted)) {
      setOpenKey(wanted);
    } else if (wanted && state.snoozed.some((decision) => decision.key === wanted)) {
      setShowSnoozed(true);
      setOpenKey(wanted);
    } else {
      toast({ title: t("toast.alreadyAnswered"), tone: "info" });
      setOpenKey(keys[0] ?? null);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("card");
    setSearchParams(next, { replace: true });
  }, [cardParam, state.isLoading, state.open, category, efforts, keys, state.snoozed, searchParams, setSearchParams, toast, allCompanies, companyId]);

  // Bring the open card into view (keyboard moves, push clicks, the next card of a session).
  useEffect(() => {
    if (!openKey) return;
    const card = rootRef.current?.querySelector<HTMLElement>(cardSelector(openKey));
    card?.scrollIntoView?.({ block: "nearest" });
  }, [openKey]);

  // Key hints on the open card's upstream controls, kept as the form changes.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof MutationObserver === "undefined") return;
    const mark = () => {
      for (const card of root.querySelectorAll<HTMLElement>("[data-decision-key]")) {
        markKeyHints(card, !touch && card.dataset.decisionKey === openKey);
      }
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "data-variant"] });
    return () => observer.disconnect();
  }, [openKey, touch]);

  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: allCompanies ? ["microvac", "all-companies", "decisions", "native"] : queryKeys.attention(companyId) }), [queryClient, companyId, allCompanies]);

  const snooze = useCallback(
    async (decision: NativeDecision, until: Date) => {
      try {
        await decisions.snooze(decision.item.companyId ?? companyId, decision.item, until.toISOString());
        await refresh();
      } catch (error) {
        toast({ title: t("toast.snoozeFailed"), body: error instanceof Error ? error.message : undefined, tone: "error" });
      }
    },
    [companyId, refresh, toast],
  );

  const wake = useCallback(
    async (decision: NativeDecision) => {
      try {
        await decisions.wake(decision.item.companyId ?? companyId, decision.item);
        await refresh();
      } catch (error) {
        toast({ title: t("toast.wakeFailed"), body: error instanceof Error ? error.message : undefined, tone: "error" });
      }
    },
    [companyId, refresh, toast],
  );

  // Keyboard (desktop): 1–9, Enter, J/K, S, ?.
  useEffect(() => {
    if (touch) return;
    const onKey = (event: KeyboardEvent) => {
      const shortcut = decisionShortcut(event);
      if (!shortcut) return;
      const card = openKey ? rootRef.current?.querySelector<HTMLElement>(cardSelector(openKey)) : null;
      const move = (step: number) => {
        if (keys.length === 0) return;
        const at = openKey ? keys.indexOf(openKey) : -1;
        const target = at < 0 ? 0 : Math.min(keys.length - 1, Math.max(0, at + step));
        setOpenKey(keys[target]!);
      };
      switch (shortcut.kind) {
        case "option": {
          const option = card ? answerOptions(card)[shortcut.index] : undefined;
          if (!option) return;
          option.click();
          break;
        }
        case "send": {
          const send = card ? sendButton(card) : null;
          if (!send || (send as HTMLButtonElement).disabled) return;
          send.click();
          break;
        }
        case "next":
          move(1);
          break;
        case "previous":
          move(-1);
          break;
        case "snooze":
          if (!openKey) return;
          setSnoozeMenuKey(openKey);
          break;
        case "help":
          setShowHelp((shown) => !shown);
          break;
        case "close-help":
          if (!showHelp) return;
          setShowHelp(false);
          break;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [touch, openKey, keys, showHelp]);

  const toggle = (key: string) => setOpenKey((current) => (current === key ? null : key));
  const cardProps = (decision: NativeDecision) => ({
    decision,
    companyId: decision.item.companyId ?? companyId,
    showCompanyIdentity: allCompanies,
    viewerId,
    open: openKey === decision.key,
    onToggle: () => toggle(decision.key),
    snoozeMenuOpen: snoozeMenuKey === decision.key,
    onSnoozeMenuChange: (open: boolean) => setSnoozeMenuKey(open ? decision.key : null),
    onSnooze: (until: Date) => void snooze(decision, until),
    onWake: () => void wake(decision),
  });

  return (
    <div ref={rootRef} className="max-w-3xl space-y-4" data-microvac-decisions="native">
      <style>{KEY_HINT_CSS}</style>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h1 className="text-xl font-bold">{t("page.title")}</h1>
          {!state.isLoading ? (
            <span className="text-sm text-muted-foreground" data-testid="decisions-left">
              {t("page.left", { count: state.open.length })}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("page.groupBy")}
            <select
              className="rounded-md border bg-background px-2 py-1 text-xs text-foreground"
              value={grouping}
              onChange={(event) => setGrouping(event.target.value as DecisionGrouping)}
            >
              {groupings.map((choice) => (
                <option key={choice} value={choice}>
                  {groupingLabel(choice)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("category.filter")}
            <select aria-label={t("category.filter")} className="rounded-md border bg-background px-2 py-1 text-xs text-foreground" value={category} onChange={(event) => setCategory(event.target.value as DecisionCategory | "")}>
              <option value="">{t("category.all")}</option>
              {DECISION_CATEGORIES.map((choice) => <option key={choice} value={choice}>{categoryLabel(choice)}</option>)}
            </select>
          </label>
          <details className="text-xs text-muted-foreground">
            <summary>{t("effort.filter")}</summary>
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">{t("effort.filter")}</legend>
              {DECISION_EFFORTS.filter((level) => level !== "unknown" || efforts.includes(level) || [...state.open, ...state.snoozed].some((decision) => decisionEffort(decision.item) === level)).map((level) => (
                <label key={level} className="flex items-center gap-1">
                  <input type="checkbox" value={level} checked={efforts.includes(level)} onChange={(event) => setEfforts((current) => event.target.checked ? [...current, level] : current.filter((entry) => entry !== level))} />
                  {effortLabel(level)}
                </label>
              ))}
            </fieldset>
          </details>
          <Button variant="ghost" size="sm" onClick={() => setSort(sort === "oldest" ? "newest" : "oldest")}>
            {sort === "oldest" ? t("page.oldestFirst") : t("page.newestFirst")}
          </Button>
          {!allCompanies ? <Button variant="ghost" size="sm" onClick={() => setHistoryOpen(true)}>{t("page.history")}</Button> : null}
          {!touch ? (
            <Button variant="ghost" size="sm" aria-label={t("page.shortcuts")} onClick={() => setShowHelp((shown) => !shown)}>
              ?
            </Button>
          ) : null}
        </div>
      </div>

      {showHelp && !touch ? <ShortcutHelp onClose={() => setShowHelp(false)} /> : null}

      {state.failedCompanies.length > 0 ? (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{t("page.partialError", { companies: state.failedCompanies.map((company) => `${company.name} (${company.issuePrefix})`).join(", ") })}</span>
          <Button variant="outline" size="sm" onClick={state.refetch}>{t("page.retry")}</Button>
        </div>
      ) : null}

      {state.error ? (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{t("page.loadError", { error: state.error.message })}</span>
          <Button variant="outline" size="sm" onClick={state.refetch}>
            {t("page.retry")}
          </Button>
        </div>
      ) : null}

      {subjectsError ? <p role="alert" className="text-sm text-destructive">{t("grouping.subjectError")}</p> : null}
      {state.isLoading ? <p className="text-sm text-muted-foreground">{t("page.loading")}</p> : null}

      {!state.isLoading && !state.error && state.failedCompanies.length === 0 && state.open.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center" data-testid="decisions-empty">
          <p className="text-sm font-medium">{t("page.emptyTitle")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("page.emptyBody")}</p>
        </div>
      ) : null}

      {!state.isLoading && !state.error && state.open.length > 0 && filtered.length === 0 ? <p className="text-sm text-muted-foreground">{t("category.empty")}</p> : null}
      {groups.map((group) => (
        <section key={group.key} className="space-y-2">
          {group.label ? (
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {group.project ? (
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: group.project.color ?? "currentColor" }} />
              ) : null}
              {group.project && (!allCompanies || group.decisions[0]?.item.companyIssuePrefix) ? (
                <Link
                  to={`${allCompanies ? `/${encodeURIComponent(group.decisions[0]!.item.companyIssuePrefix!)}` : ""}/projects/${encodeURIComponent(group.project.id)}`}
                  className="underline-offset-2 hover:underline focus-visible:underline"
                >
                  {group.label}
                </Link>
              ) : group.label}
              <span className="font-normal">{group.decisions.length}</span>
            </h2>
          ) : null}
          {group.decisions.map((decision) => (
            <DecisionCard key={decision.key} {...cardProps(decision)} />
          ))}
        </section>
      ))}

      {filteredSnoozed.length > 0 ? (
        <section className="space-y-2">
          <button
            type="button"
            className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            aria-expanded={showSnoozed}
            onClick={() => setShowSnoozed((shown) => !shown)}
          >
            {showSnoozed ? "▾" : "▸"} {t("page.snoozed", { count: filteredSnoozed.length })}
          </button>
          {showSnoozed ? filteredSnoozed.map((decision) => <DecisionCard key={decision.key} {...cardProps(decision)} />) : null}
        </section>
      ) : null}

      {!allCompanies ? <decisions.History companyId={companyId} open={historyOpen} onOpenChange={setHistoryOpen} /> : null}
    </div>
  );
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <div className="rounded-lg border bg-card p-3 text-sm" role="dialog" aria-label={t("page.shortcuts")}>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-medium">{t("page.shortcuts")}</span>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t("page.close")}
        </Button>
      </div>
      <ul className="grid gap-1 sm:grid-cols-2">
        {SHORTCUT_HELP.map((entry) => (
          <li key={entry.labelKey} className="flex items-center gap-2">
            <span className="flex gap-1">
              {entry.keys.map((key) => (
                <kbd key={key} className="rounded border px-1 font-mono text-[10px] text-muted-foreground">
                  {key}
                </kbd>
              ))}
            </span>
            <span className="text-muted-foreground">{t(entry.labelKey)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface DecisionCardProps {
  decision: NativeDecision;
  companyId: string;
  showCompanyIdentity: boolean;
  viewerId: string | null;
  open: boolean;
  onToggle: () => void;
  snoozeMenuOpen: boolean;
  onSnoozeMenuChange: (open: boolean) => void;
  onSnooze: (until: Date) => void;
  onWake: () => void;
}

function DecisionCard({ decision, companyId, showCompanyIdentity, viewerId, open, onToggle, snoozeMenuOpen, onSnoozeMenuChange, onSnooze, onWake }: DecisionCardProps) {
  const t = useT();
  const { item } = decision;
  const [showContext, setShowContext] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  // A long question folds to four lines, so the answer controls stay in view.
  useQuestionFold(bodyRef, open);
  const agent = decisionAgentName(item);
  const title = item.subject.title ?? item.relatedIssue?.title ?? decisionTypeLabel(item);
  const issue = item.relatedIssue ?? (item.subject.href ? item.subject : null);
  // MON-1238: the 5-tone vocabulary (left rail, tinted source icon, severity badge).
  const tone = decisions.tone(item);
  const source = decisions.sourceMeta(item.sourceKind);
  const SourceIcon = source.icon;
  const severity = decisions.severityBadge(item.severity);
  // MON-1244: company-wide "colour by decision type" accent dot, additive only.
  const { prefs: typeColorPrefs } = decisions.typeColor.useDecisionTypeColorPrefs();
  const cardType =
    item.sourceKind === "issue_thread_interaction" && typeof item.subject.metadata?.kind === "string"
      ? decisions.typeColor.cardTypeForKind(item.subject.metadata.kind)
      : null;
  return (
    <article
      data-decision-key={decision.key}
      data-open={open || undefined}
      data-decision-accent-type={typeColorPrefs.enabled && cardType ? cardType : undefined}
      // MON-1410 reopened (Sakura, round 6): same full bg+border tint as the
      // issue thread's pending card — a 1px left rail alone read as "no
      // colour at all" on this list (Antoine, 10/12). Falls back to the old
      // thin tone rail (MON-1238) only when the setting is off or the row
      // has no decision type.
      style={typeColorPrefs.enabled && cardType ? decisions.typeColor.hueTintVars(typeColorPrefs.colors[cardType]) : undefined}
      className={cn(
        "relative overflow-hidden rounded-lg border bg-card",
        typeColorPrefs.enabled && cardType && "border",
        open && "ring-1 ring-primary/40",
      )}
    >
      {!typeColorPrefs.enabled || !cardType ? (
        <span aria-hidden data-decision-rail className={cn("absolute inset-y-0 left-0 w-1", tone.accent)} />
      ) : null}
      <div className="flex items-start gap-1 p-3 pl-4">
        <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open} onClick={onToggle}>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant={decision.marker === "for-you" ? "default" : "outline"}>{decision.marker === "for-you" ? t("card.forYou") : t("card.anyone")}</Badge>
            <SourceIcon aria-hidden className={cn("h-3.5 w-3.5", tone.icon)} />
            <span>{decisionTypeLabel(item)}</span>
            <span title={t("effort.estimated")} className="rounded-full border px-1.5 py-0.5">{t("effort.badge", { level: effortLabel(decisionEffort(item)) })}</span>
            {showCompanyIdentity ? (
              <CompanyChip name={item.companyName} issuePrefix={item.companyIssuePrefix} logoUrl={item.companyLogoUrl} />
            ) : null}
            {typeColorPrefs.enabled && cardType ? (
              <span
                aria-hidden
                data-testid="decision-type-color-dot"
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: decisions.typeColor.hueColorVar(typeColorPrefs.colors[cardType]) }}
              />
            ) : null}
            {severity ? (
              <span data-testid="decision-severity-badge" className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-medium", severity.className)}>
                {severity.label}
              </span>
            ) : null}
            {agent ? <span>· {agent}</span> : null}
            <span>· {relativeTime(decisionAskedAt(decision))}</span>
            {decision.snoozedUntil ? <span>· {t("card.snoozedUntil", { date: new Date(decision.snoozedUntil).toLocaleString() })}</span> : null}
          </div>
          <h3 className="mt-1 text-sm font-medium leading-snug">{title}</h3>
        </button>
        {decision.snoozedUntil ? (
          <Button variant="outline" size="sm" onClick={onWake}>
            {t("card.wake")}
          </Button>
        ) : (
          <DropdownMenu open={snoozeMenuOpen} onOpenChange={onSnoozeMenuChange}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t("card.moreActions")}>
                …
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t("card.snooze")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {snoozePresets(new Date()).map((preset) => (
                <DropdownMenuItem key={preset.key} onSelect={() => onSnooze(preset.until)}>
                  {preset.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {open ? (
        <div ref={bodyRef} className="space-y-3 border-t px-3 pb-3 pt-3">
          <decisions.AnswerForm item={item} companyId={companyId} currentUserId={viewerId} />
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {item.whyNow ? (
              <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => setShowContext((shown) => !shown)}>
                {showContext ? t("card.hideContext") : t("card.showContext")}
              </button>
            ) : null}
            {issue?.href ? (
              <Link to={issue.href} className="text-muted-foreground underline-offset-2 hover:underline">
                {issue.identifier ?? t("card.openIssue")}
              </Link>
            ) : null}
          </div>
          {showContext && item.whyNow ? <MarkdownBody className="text-sm">{item.whyNow}</MarkdownBody> : null}
        </div>
      ) : null}
    </article>
  );
}
