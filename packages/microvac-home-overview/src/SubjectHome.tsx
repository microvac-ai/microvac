/**
 * The home page by subject (ADR 0047): the counters, the results since the last
 * visit, one line per subject below its goal, the subjects set aside, then the
 * routines. The host page gives the period and the count of blocked tasks.
 */
import type { ReactNode } from "react";
import {
  api, Button, Collapsible, CollapsibleContent, CollapsibleTrigger, decisions, DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger, i18n, icons, Link, relativeTime, StatusIcon, useMutation, useQuery, useQueryClient, type AttentionCard,
} from "@microvac/ui";
import { groupByGoal, sumProgress, treeLines, withStates, type LiveRun, type Overview, type SubjectStatus, type Task, type Waiting } from "./home-model.js";
import { ProgressBar, StateBadge, StateIcon, StateMark, SubjectProgress, Tile } from "./SubjectStatus.js";
import { isNotFound } from "./SubjectPicker.js";
import { NAMESPACE } from "./messages.js";

export interface SubjectHomeProps {
  companyId: string;
  companyPrefix: string;
  /** ISO date; absent while the host page loads it. */
  since?: string;
  /** The period that `since` starts. */
  period: "last_visit" | "24h" | "7d";
  /** Absent while the host page loads it. */
  blockedTasks?: number;
}

const REFRESH_MS = 60_000;
const HEADING = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
/** The cards a person answers, as on the Decisions page. */
const DECISION_KINDS = ["issue_thread_interaction", "decision", "approval", "budget_alert", "join_request"];
const PAGE = 100;

const baseOf = (companyId: string) => `/companies/${encodeURIComponent(companyId)}/home-overview`;
const keyOf = (companyId: string) => ["microvac", "subjects", companyId];
const taskOf = ({ subject, relatedIssue }: AttentionCard) => (subject.metadata?.issueId as string | undefined) ?? relatedIssue?.id;

/** The subject of each task; the route takes one page of tasks at a time. */
async function subjectsOf(companyId: string, tasks: (string | null | undefined)[]): Promise<(taskId: string | null | undefined) => string | null> {
  const taskIds = [...new Set(tasks.filter((id) => typeof id === "string"))];
  const subjects: Record<string, { id: string }> = {};
  for (let at = 0; at < taskIds.length; at += PAGE) {
    const page = await api.get<{ subjects: typeof subjects }>(`${baseOf(companyId)}/task-subjects?taskIds=${taskIds.slice(at, at + PAGE).join(",")}`);
    Object.assign(subjects, page.subjects);
  }
  return (taskId) => subjects[taskId ?? ""]?.id ?? null;
}

async function loadRuns(companyId: string): Promise<LiveRun[]> {
  const live = await api.get<{ id: string; status: string; agentName: string; startedAt: string | null; issueId: string | null }[]>(`/companies/${encodeURIComponent(companyId)}/live-runs`);
  const running = live.filter(({ status }) => status === "running");
  const subjectOf = await subjectsOf(companyId, running.map(({ issueId }) => issueId));
  return running.map(({ id, agentName, startedAt, issueId }) => ({ id, agentName, startedAt, subjectId: subjectOf(issueId) }));
}

async function loadWaiting(companyId: string): Promise<Waiting[]> {
  const feeds = await Promise.all((["mine", "unassigned", "company"] as const).map((view) => decisions.listAttention(companyId, { view, all: true })));
  const byId = new Map(feeds.flatMap(({ items }) => items).map((item) => [item.id, item]));
  const cards = decisions.foldObligations([...byId.values()]).cards.filter(({ sourceKind }) => DECISION_KINDS.includes(sourceKind));
  const subjectOf = await subjectsOf(companyId, cards.map(taskOf));
  return cards.map((item) => ({
    card: `${item.sourceKind}:${item.subject.id}`,
    title: item.subject.title ?? item.relatedIssue?.title ?? item.whyNow,
    subjectId: subjectOf(taskOf(item)),
  }));
}

export function SubjectHome({ companyId, companyPrefix, since, period, blockedTasks }: SubjectHomeProps) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const key = keyOf(companyId);
  const live = { enabled: since !== undefined, retry: false, refetchInterval: REFRESH_MS };
  const view = useQuery<Overview>({ ...live, queryKey: [...key, "overview", since], queryFn: () => api.get(`${baseOf(companyId)}/overview?since=${encodeURIComponent(since ?? "")}`) });
  const goals = useQuery<{ id: string; title: string }[]>({ ...live, queryKey: [...key, "goals"], queryFn: () => api.get(`/companies/${encodeURIComponent(companyId)}/goals`) });
  const waiting = useQuery<Waiting[]>({ ...live, queryKey: [...key, "waiting"], queryFn: () => loadWaiting(companyId) });
  // A person who cannot read the runs still gets the page: the task statuses say what moves.
  const runs = useQuery<LiveRun[]>({ ...live, queryKey: [...key, "runs"], queryFn: () => loadRuns(companyId) });

  if (isNotFound(view.error)) return <p className="text-sm text-muted-foreground">{t("home.off")}</p>;
  if (view.error || goals.error) return <p role="alert" className="text-sm text-destructive">{t("home.loadError")}</p>;
  if (!view.data || !goals.data) return <p className="text-sm text-muted-foreground">{t("home.loading")}</p>;

  const { delivered, subjects, unsorted, automatic } = view.data;
  const titles = new Map(subjects.map(({ id, title }) => [id, title]));
  const lines = withStates(subjects, waiting.data ?? [], runs.data ?? []);
  const aside = lines.filter(({ state }) => state === "set_aside");
  const groups = groupByGoal(lines, goals.data);
  const agents = new Set((runs.data ?? []).map(({ agentName }) => agentName)).size;
  const lineOf = (subject: SubjectStatus) => <SubjectRow key={subject.id} companyId={companyId} companyPrefix={companyPrefix} subject={subject} />;
  return (
    <div className="flex flex-col gap-6" data-subject-home={companyId}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile state="waiting" value={waiting.data?.length} label={t("home.tile.waiting")} to={`/${companyPrefix}/decisions`} />
        <Tile state="blocked" value={blockedTasks} label={t("home.tile.blocked")} to={`/${companyPrefix}/blocked`} />
        <Tile state="running" value={lines.filter(({ states }) => states.includes("running")).length} label={t("home.tile.running")} hint={agents > 0 ? t("home.agents", { count: agents }) : null} />
        <Tile state="done" value={sumProgress(lines).doneSince} label={t("home.tile.done")} hint={t(`home.since.${period}`)} />
      </div>

      <section className="flex flex-col gap-2">
        <h2 className={HEADING}>{t(`home.since.${period}`)}</h2>
        {delivered.length === 0 ? <p className="text-sm text-muted-foreground">{t("home.nothing")}</p> : null}
        <ul className="flex flex-col gap-2">
          {delivered.map(({ taskId, subjectId, text, at }) => (
            <li key={taskId} className="flex items-start gap-2 text-sm">
              <span className="pt-0.5"><StateIcon state="done" /></span>
              <span className="min-w-0">
                <Link to={`/${companyPrefix}/issues/${taskId}`} className="text-foreground hover:underline">{text}</Link>
                <span className="ml-2 text-xs text-muted-foreground">{[titles.get(subjectId ?? ""), relativeTime(at)].filter(Boolean).join(" · ")}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {waiting.error ? <p role="alert" className="text-sm text-destructive">{t("home.waitingError")}</p> : null}
      {subjects.length === 0 ? <p className="text-sm text-muted-foreground">{t("home.noSubject")}</p> : null}
      {groups.map(({ goalId, title, subjects: members }) => (
        <GoalSection key={goalId ?? "none"} title={title ?? t("home.noGoal")} subjects={members}>{members.map(lineOf)}</GoalSection>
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

function GoalSection({ title, subjects, children }: { title: string; subjects: SubjectStatus[]; children: ReactNode }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const progress = sumProgress(subjects);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-foreground">
          <icons.Target aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {title}
        </h2>
        {progress.total > 0 ? (
          <div className="flex w-full items-center gap-2 sm:w-64">
            <ProgressBar progress={progress} label={title} />
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t("home.progress", { done: progress.done, total: progress.total })}</span>
          </div>
        ) : null}
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">{children}</ul>
    </section>
  );
}

function SubjectRow({ companyId, companyPrefix, subject }: { companyId: string; companyPrefix: string; subject: SubjectStatus }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const client = useQueryClient();
  const change = useMutation<unknown, "active" | "set_aside" | "closed">({
    mutationFn: (state) => api.patch(`${baseOf(companyId)}/subjects/${subject.id}`, { state }),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(companyId) }),
  });
  const [first, ...others] = subject.waiting;
  const [run] = subject.runs;
  const other = subject.state === "active" ? "set_aside" : "active";
  return (
    <li className="p-3" data-subject={subject.id}>
      <Collapsible>
        <div className="flex items-start gap-3">
          <StateMark state={subject.states[0]} />
          <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:gap-6">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <CollapsibleTrigger className="group flex items-center gap-1 text-left text-sm font-semibold text-foreground hover:underline">
                  {subject.title}
                  <icons.ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                </CollapsibleTrigger>
                {subject.states.map((state) => <StateBadge key={state} state={state} />)}
              </div>
              {first ? (
                <Link to={`/${companyPrefix}/decisions?card=${encodeURIComponent(first.card)}`} className="text-sm text-foreground hover:underline">
                  {first.title} {others.length > 0 ? <span className="text-muted-foreground">{t("home.more", { count: others.length })}</span> : null}
                </Link>
              ) : null}
              {subject.latest ? <p className="text-sm text-muted-foreground">{`${subject.latest.text} · ${relativeTime(subject.latest.at)}`}</p> : null}
              {run ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <icons.Bot aria-hidden="true" className="size-3.5 shrink-0 text-(--status-task-icon-in_progress)" />
                  {[t("home.working", { agents: [...new Set(subject.runs.map(({ agentName }) => agentName))].join(", ") }), run.startedAt ? relativeTime(run.startedAt) : null].filter(Boolean).join(" · ")}
                </p>
              ) : null}
              {change.error ? <p role="alert" className="text-xs text-destructive">{t("home.saveError")}</p> : null}
            </div>
            <div className="shrink-0 sm:w-48"><SubjectProgress progress={subject.progress} title={subject.title} /></div>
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
