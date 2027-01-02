/**
 * The home page by subject (ADR 0047): the results since the last visit, one
 * line per subject below its goal, the subjects set aside, then the routines.
 * The host page gives the period and draws the counters above.
 */
import {
  api, Button, Collapsible, CollapsibleContent, CollapsibleTrigger, decisions, DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger, i18n, Link, relativeTime, StatusIcon, useMutation, useQuery, useQueryClient, type AttentionCard,
} from "@microvac/ui";
import { groupByGoal, treeLines, type Overview, type SubjectLine, type Task, type Waiting } from "./home-model.js";
import { isNotFound } from "./SubjectPicker.js";
import { NAMESPACE } from "./messages.js";

export interface SubjectHomeProps {
  companyId: string;
  companyPrefix: string;
  /** ISO date; absent while the host page loads it. */
  since?: string;
  /** The period that `since` starts. */
  period: "last_visit" | "24h" | "7d";
}

const REFRESH_MS = 60_000;
const HEADING = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
/** The cards a person answers, as on the Decisions page. */
const DECISION_KINDS = ["issue_thread_interaction", "decision", "approval", "budget_alert", "join_request"];
const PAGE = 100;

const baseOf = (companyId: string) => `/companies/${encodeURIComponent(companyId)}/home-overview`;
const keyOf = (companyId: string) => ["microvac", "subjects", companyId];
const taskOf = ({ subject, relatedIssue }: AttentionCard) => (subject.metadata?.issueId as string | undefined) ?? relatedIssue?.id;

async function loadWaiting(companyId: string): Promise<Waiting[]> {
  const feeds = await Promise.all((["mine", "unassigned", "company"] as const).map((view) => decisions.listAttention(companyId, { view, all: true })));
  const byId = new Map(feeds.flatMap(({ items }) => items).map((item) => [item.id, item]));
  const cards = decisions.foldObligations([...byId.values()]).cards.filter(({ sourceKind }) => DECISION_KINDS.includes(sourceKind));
  const taskIds = [...new Set(cards.map(taskOf).filter((id) => id !== undefined))];
  const subjects: Record<string, { id: string }> = {};
  for (let at = 0; at < taskIds.length; at += PAGE) {
    const page = await api.get<{ subjects: typeof subjects }>(`${baseOf(companyId)}/task-subjects?taskIds=${taskIds.slice(at, at + PAGE).join(",")}`);
    Object.assign(subjects, page.subjects);
  }
  return cards.map((item) => ({
    card: `${item.sourceKind}:${item.subject.id}`,
    title: item.subject.title ?? item.relatedIssue?.title ?? item.whyNow,
    subjectId: subjects[taskOf(item) ?? ""]?.id ?? null,
  }));
}

export function SubjectHome({ companyId, companyPrefix, since, period }: SubjectHomeProps) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const key = keyOf(companyId);
  const live = { enabled: since !== undefined, retry: false, refetchInterval: REFRESH_MS };
  const view = useQuery<Overview>({ ...live, queryKey: [...key, "overview", since], queryFn: () => api.get(`${baseOf(companyId)}/overview?since=${encodeURIComponent(since ?? "")}`) });
  const goals = useQuery<{ id: string; title: string }[]>({ ...live, queryKey: [...key, "goals"], queryFn: () => api.get(`/companies/${encodeURIComponent(companyId)}/goals`) });
  const waiting = useQuery<Waiting[]>({ ...live, queryKey: [...key, "waiting"], queryFn: () => loadWaiting(companyId) });

  if (isNotFound(view.error)) return <p className="text-sm text-muted-foreground">{t("home.off")}</p>;
  if (view.error || goals.error) return <p role="alert" className="text-sm text-destructive">{t("home.loadError")}</p>;
  if (!view.data || !goals.data) return <p className="text-sm text-muted-foreground">{t("home.loading")}</p>;

  const { delivered, subjects, unsorted, automatic } = view.data;
  const titles = new Map(subjects.map(({ id, title }) => [id, title]));
  const cards = waiting.data ?? [];
  const aside = subjects.filter(({ state }) => state === "set_aside");
  const groups = groupByGoal(subjects, goals.data, cards);
  const lineOf = (subject: SubjectLine) => (
    <SubjectRow key={subject.id} companyId={companyId} companyPrefix={companyPrefix} subject={subject} waiting={cards.filter(({ subjectId }) => subjectId === subject.id)} />
  );
  return (
    <div className="flex flex-col gap-6" data-subject-home={companyId}>
      {waiting.data ? (
        <Link to={`/${companyPrefix}/decisions`} className="text-sm font-medium text-foreground hover:underline">{t("home.decisions", { count: cards.length })}</Link>
      ) : null}
      <section className="flex flex-col gap-2">
        <h2 className={HEADING}>{t(`home.since.${period}`)}</h2>
        {delivered.length === 0 ? <p className="text-sm text-muted-foreground">{t("home.nothing")}</p> : null}
        <ul className="flex flex-col gap-2">
          {delivered.map(({ taskId, subjectId, text, at }) => (
            <li key={taskId} className="text-sm">
              <Link to={`/${companyPrefix}/issues/${taskId}`} className="text-foreground hover:underline">{text}</Link>
              <span className="ml-2 text-xs text-muted-foreground">{[titles.get(subjectId ?? ""), relativeTime(at)].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      </section>

      {waiting.error ? <p role="alert" className="text-sm text-destructive">{t("home.waitingError")}</p> : null}
      {subjects.length === 0 ? <p className="text-sm text-muted-foreground">{t("home.noSubject")}</p> : null}
      {groups.map(({ goalId, title, subjects: lines }) => (
        <section key={goalId ?? "none"} className="flex flex-col gap-2">
          <h2 className={HEADING}>{title ?? t("home.noGoal")}</h2>
          <ul className="divide-y divide-border rounded-lg border border-border">{lines.map(lineOf)}</ul>
        </section>
      ))}
      <TaskFold label={t("home.unsorted", { count: unsorted.length })} tasks={unsorted} companyPrefix={companyPrefix} />

      {aside.length > 0 ? (
        <section className="flex flex-col gap-2 opacity-60" data-subjects-aside="">
          <h2 className={HEADING}>{t("home.setAside")}</h2>
          <p className="text-xs text-muted-foreground">{t("home.setAsideHint")}</p>
          <ul className="divide-y divide-border rounded-lg border border-border">{aside.map(lineOf)}</ul>
        </section>
      ) : null}
      <TaskFold label={t("home.automatic", { count: automatic.length })} tasks={automatic} companyPrefix={companyPrefix} />
    </div>
  );
}

function SubjectRow({ companyId, companyPrefix, subject, waiting }: { companyId: string; companyPrefix: string; subject: SubjectLine; waiting: Waiting[] }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const client = useQueryClient();
  const change = useMutation<unknown, "active" | "set_aside" | "closed">({
    mutationFn: (state) => api.patch(`${baseOf(companyId)}/subjects/${subject.id}`, { state }),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(companyId) }),
  });
  const [first, ...others] = waiting;
  const other = subject.state === "active" ? "set_aside" : "active";
  return (
    <li className="p-3" data-subject={subject.id}>
      <Collapsible>
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <CollapsibleTrigger className="flex flex-wrap items-baseline gap-x-2 text-left text-sm font-medium text-foreground hover:underline">
              {subject.title}
              <span className="text-xs font-normal text-muted-foreground">{t("home.open", { count: subject.openTasks })}</span>
            </CollapsibleTrigger>
            <p className="text-sm text-muted-foreground">{subject.latest ? `${subject.latest.text} · ${relativeTime(subject.latest.at)}` : t("home.noResult")}</p>
            {first ? (
              <Link to={`/${companyPrefix}/decisions?card=${encodeURIComponent(first.card)}`} className="text-sm font-medium text-foreground underline">
                {t("home.waiting", { title: first.title })} {others.length > 0 ? t("home.more", { count: others.length }) : null}
              </Link>
            ) : null}
            {change.error ? <p role="alert" className="text-xs text-destructive">{t("home.saveError")}</p> : null}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" disabled={change.isPending} aria-label={t("home.actions", { title: subject.title })}>…</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => change.mutate(other)}>{t(other === "active" ? "home.resume" : "home.putAside")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => change.mutate("closed")}>{t("home.close")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <CollapsibleContent>
          <SubjectTree companyId={companyId} companyPrefix={companyPrefix} subjectId={subject.id} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

/** Mounted when the person opens the subject, so the tree loads only then. */
function SubjectTree({ companyId, companyPrefix, subjectId }: { companyId: string; companyPrefix: string; subjectId: string }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const tree = useQuery<{ tasks: Task[] }>({ queryKey: [...keyOf(companyId), "tree", subjectId], queryFn: () => api.get(`${baseOf(companyId)}/subjects/${subjectId}/tasks`), retry: false });
  if (tree.error) return <p role="alert" className="pt-2 text-sm text-destructive">{t("home.loadError")}</p>;
  if (!tree.data) return <p className="pt-2 text-sm text-muted-foreground">{t("home.loading")}</p>;
  return <TaskLines lines={treeLines(tree.data.tasks)} companyPrefix={companyPrefix} />;
}

function TaskFold({ label, tasks, companyPrefix }: { label: string; tasks: Task[]; companyPrefix: string }) {
  if (tasks.length === 0) return null;
  return (
    <Collapsible>
      <CollapsibleTrigger className={`${HEADING} hover:underline`}>{label}</CollapsibleTrigger>
      <CollapsibleContent>
        <TaskLines lines={tasks.map((task) => ({ task, depth: 0 }))} companyPrefix={companyPrefix} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function TaskLines({ lines, companyPrefix }: { lines: { task: Task; depth: number }[]; companyPrefix: string }) {
  return (
    <ul className="flex flex-col gap-1 pt-2">
      {lines.map(({ task, depth }) => (
        <li key={task.id} className="flex items-center gap-2 text-sm" style={{ paddingInlineStart: `${depth}rem` }}>
          <StatusIcon status={task.status} />
          <Link to={`/${companyPrefix}/issues/${task.identifier ?? task.id}`} className="min-w-0 truncate hover:underline">{task.title}</Link>
        </li>
      ))}
    </ul>
  );
}
