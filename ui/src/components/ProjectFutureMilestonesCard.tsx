import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, GripVertical, Plus, Trash2 } from "lucide-react";

import type { ProjectFutureMilestone } from "@paperclipai/shared";
import { t as T } from "@/i18n";
import { projectsApi } from "@/api/projects";
import { describeError } from "@/api/errors";
import { InlineBanner } from "@/components/InlineBanner";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { queryKeys } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

export interface ProjectFutureMilestonesCardProps {
  projectId: string;
  companyId?: string;
  className?: string;
}

/**
 * Lightweight, free-text future milestones for a project (D022). Deliberately
 * NOT shown on the project list/tiles (Projects.tsx) and NOT expanded by
 * default on ProjectDetail — the list is only fetched once the user clicks
 * to expand this card, keeping it opt-in rather than ambient.
 */
export function ProjectFutureMilestonesCard({ projectId, companyId, className }: ProjectFutureMilestonesCardProps) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [draftLabel, setDraftLabel] = useState("");
  const [draftDueApprox, setDraftDueApprox] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  const listQueryKey = queryKeys.projects.futureMilestones(projectId);

  const listQuery = useQuery({
    queryKey: listQueryKey,
    queryFn: () => projectsApi.listFutureMilestones(projectId, companyId),
    enabled: expanded,
  });
  const listView = useQueryView(listQuery);
  const milestones = listQuery.data ?? [];

  const invalidate = () => queryClient.invalidateQueries({ queryKey: listQueryKey });

  const createMutation = useMutation({
    mutationFn: () =>
      projectsApi.createFutureMilestone(
        projectId,
        { label: draftLabel.trim(), dueApprox: draftDueApprox.trim() || null },
        companyId,
      ),
    onMutate: () => setActionError(null),
    onSuccess: async () => {
      setDraftLabel("");
      setDraftDueApprox("");
      await invalidate();
    },
    onError: (error) => setActionError(describeError(error).body),
  });

  const removeMutation = useMutation({
    mutationFn: (milestoneId: string) => projectsApi.removeFutureMilestone(projectId, milestoneId, companyId),
    onMutate: () => setActionError(null),
    onSuccess: invalidate,
    onError: (error) => setActionError(describeError(error).body),
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => projectsApi.reorderFutureMilestones(projectId, orderedIds, companyId),
    onMutate: () => setActionError(null),
    onSuccess: invalidate,
    onError: (error) => setActionError(describeError(error).body),
  });

  function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      return;
    }
    const ids = milestones.map((m) => m.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from === -1 || to === -1) {
      setDragId(null);
      return;
    }
    const reordered = [...ids];
    reordered.splice(from, 1);
    reordered.splice(to, 0, dragId);
    setDragId(null);
    reorderMutation.mutate(reordered);
  }

  return (
    <section className={cn("space-y-3", className)}>
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left text-sm font-semibold"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        {T("components.ProjectFutureMilestonesCard.title")}
      </button>

      {!expanded ? null : (
        <div className="space-y-3">
          {actionError ? (
            <InlineBanner tone="warning" title={T("components.ProjectFutureMilestonesCard.actionFailed")}>
              {actionError}
            </InlineBanner>
          ) : null}

          {listView.kind === "error" ? (
            <QueryErrorState
              size="panel"
              error={listView.error}
              action={T("components.ProjectFutureMilestonesCard.loadFailed")}
              onRetry={listView.retry}
              retrying={listView.isFetching}
            />
          ) : null}

          {listView.kind === "ready" || listView.kind === "stale" ? (
            <ul className="space-y-1" data-testid="future-milestones-list">
              {milestones.length === 0 ? (
                <li className="text-sm text-muted-foreground">
                  {T("components.ProjectFutureMilestonesCard.empty")}
                </li>
              ) : (
                milestones.map((milestone: ProjectFutureMilestone) => (
                  <li
                    key={milestone.id}
                    draggable
                    onDragStart={() => setDragId(milestone.id)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => handleDrop(milestone.id)}
                    className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
                    data-testid="future-milestone-item"
                  >
                    <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="flex-1 truncate">{milestone.label}</span>
                    {milestone.dueApprox ? (
                      <span className="shrink-0 text-xs text-muted-foreground">{milestone.dueApprox}</span>
                    ) : null}
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={T("components.ProjectFutureMilestonesCard.removeMilestone", { label: milestone.label })}
                      onClick={() => removeMutation.mutate(milestone.id)}
                      disabled={removeMutation.isPending}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                ))
              )}
            </ul>
          ) : null}

          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draftLabel.trim() || createMutation.isPending) return;
              createMutation.mutate();
            }}
          >
            <Input
              value={draftLabel}
              onChange={(event) => setDraftLabel(event.target.value)}
              placeholder={T("components.ProjectFutureMilestonesCard.milestoneLabel")}
              aria-label={T("components.ProjectFutureMilestonesCard.milestoneLabel")}
              className="sm:flex-1"
            />
            <Input
              value={draftDueApprox}
              onChange={(event) => setDraftDueApprox(event.target.value)}
              placeholder={T("components.ProjectFutureMilestonesCard.dueApproxPlaceholder")}
              aria-label={T("components.ProjectFutureMilestonesCard.dueApproxAria")}
              className="sm:w-40"
            />
            <Button type="submit" size="sm" disabled={!draftLabel.trim() || createMutation.isPending}>
              <Plus className="h-4 w-4" />
              {T("components.ProjectFutureMilestonesCard.add")}
            </Button>
          </form>
        </div>
      )}
    </section>
  );
}
