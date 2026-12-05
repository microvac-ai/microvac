/**
 * The Map tab of a Wayfinder task: children grouped by mode, open questions,
 * the plan, progress. Reads the board API through Microvac UI.
 */
import type { MouseEvent, ReactNode } from "react";
import { api, Badge, cn, useQuery } from "@microvac/ui";
import { useT } from "./i18n.js";
import {
  buildMap,
  grillingChildren,
  type MapChild,
  type MapInteraction,
  type MapPlanDocument,
  type MapTask,
  type WayfinderMap,
} from "./map-model.js";

/** What the task page hands the tab (`TaskModeTabContext` in `@paperclipai/shared`). */
export interface MapTabContext {
  companyId: string;
  issueId: string;
  identifier: string | null;
  workMode: string;
  taskHref(ref: string): string;
  openTask(ref: string): void;
}

const DOCUMENT_BATCH_MAX = 200;

async function loadMap(context: MapTabContext): Promise<WayfinderMap> {
  const company = encodeURIComponent(context.companyId);
  const children = await api.get<MapChild[]>(`/companies/${company}/issues?parentId=${encodeURIComponent(context.issueId)}`);
  const ids = children.map((child) => child.id).slice(0, DOCUMENT_BATCH_MAX);
  const [plans, interactions] = await Promise.all([
    ids.length
      ? api
          .get<{ items: MapPlanDocument[] }>(`/companies/${company}/issue-documents?key=plan&includeBody=false&issueIds=${ids.join(",")}`)
          .then((batch) => batch.items)
      : Promise.resolve([] as MapPlanDocument[]),
    Promise.all(
      grillingChildren(children).map(async (child) => [
        child.id,
        await api.get<MapInteraction[]>(`/issues/${encodeURIComponent(child.id)}/interactions`),
      ] as const),
    ),
  ]);
  return buildMap(children, new Map(interactions), plans);
}

function TaskLink({ task, context }: { task: MapTask; context: MapTabContext }) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    context.openTask(task.ref);
  };
  return (
    <a href={context.taskHref(task.ref)} onClick={open} className="min-w-0 break-words hover:underline">
      <span className="mr-1.5 font-mono text-xs text-muted-foreground">{task.ref}</span>
      <span className={cn(task.finished && "text-muted-foreground line-through")}>{task.title}</span>
    </a>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function MapView({ map, context }: { map: WayfinderMap; context: MapTabContext }) {
  const t = useT();
  const { done, total } = map.progress;
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="space-y-6" data-testid="wayfinder-map">
      <Section title={t("progress")} aside={<span className="text-xs text-muted-foreground">{t("done", { done, total })}</span>}>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-label={t("childrenDone")}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
      </Section>

      <Section title={t("questions")} aside={<Badge variant="outline">{map.questions.length}</Badge>}>
        {map.questions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noQuestion")}</p>
        ) : (
          <ul className="space-y-2">
            {map.questions.map((question) => (
              <li key={question.interactionId} className="rounded-md border border-border p-3 text-sm">
                <div className="font-medium">{question.title}</div>
                {question.prompts.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {question.prompts.map((prompt, index) => (
                      <li key={index}>{prompt}</li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-2 text-xs">
                  <TaskLink task={question.task} context={context} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("plan")}>
        {map.plans.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noPlan")}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {map.plans.map((plan) => (
              <li key={plan.task.id} className="flex flex-wrap items-center gap-2">
                <TaskLink task={plan.task} context={context} />
                <Badge variant="outline">{plan.documentTitle === null ? t("noPlanDocument") : plan.documentTitle || t("plan")}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {map.groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noChild")}</p>
      ) : (
        map.groups.map((group) => (
          <Section
            key={group.mode}
            title={t(group.labelKey)}
            aside={
              <span className="text-xs text-muted-foreground">
                {group.tasks.filter((task) => task.status === "done").length} / {group.tasks.length}
              </span>
            }
          >
            <ul className="divide-y divide-border rounded-md border border-border text-sm">
              {group.tasks.map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <TaskLink task={task} context={context} />
                  <Badge variant="secondary" className="shrink-0">{task.status.replace(/_/g, " ")}</Badge>
                </li>
              ))}
            </ul>
          </Section>
        ))
      )}
    </div>
  );
}

export function MapTab({ context }: { context: MapTabContext }) {
  const t = useT();
  const query = useQuery({
    queryKey: ["microvac", "wayfinder", "map", context.issueId],
    queryFn: () => loadMap(context),
  });
  if (query.isPending) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (query.error || !query.data) {
    return (
      <p className="text-sm text-destructive" role="alert">
        {t("loadError", { error: query.error instanceof Error ? query.error.message : t("unknownError") })}
      </p>
    );
  }
  return <MapView map={query.data} context={context} />;
}
