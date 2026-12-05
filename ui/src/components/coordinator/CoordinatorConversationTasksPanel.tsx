import { useQueryView } from "@/components/QueryView";
import { useMemo, useState } from "react";
import { useCoordinatorChatTaskHandoffs } from "./CoordinatorChatTaskHandoffs";
import { CoordinatorCreatedTaskLink } from "./CoordinatorTaskCommitment";
import { ToolbarSearch } from "@/components/ToolbarSearch";
import { NativeSelect } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";

/** The task list is source-conversation scoped, independent of reassignment. */
export function CoordinatorConversationTasksPanel({ conversationIssueId }: { conversationIssueId: string }) {
  const tasks = useCoordinatorChatTaskHandoffs(conversationIssueId);
  const tasksView = useQueryView(tasks);
  const waiting = ["loading", "reconnecting"].includes(tasksView.kind);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("newest");
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return tasks.handoffs.filter(task => (!status || task.status === status) && (!needle || `${task.identifier ?? ""} ${task.title}`.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => sort === "title" ? a.title.localeCompare(b.title) : (sort === "oldest" ? 1 : -1) * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()));
  }, [tasks.handoffs, query, status, sort]);
  return <section className="space-y-4" aria-label={T("components.coordinator.CoordinatorConversationTasksPanel.tasksFromThisConversation")}>
    <div className="space-y-1"><h2 className="text-lg font-medium">{T("components.coordinator.CoordinatorConversationTasksPanel.tasks")}</h2><p className="text-sm text-muted-foreground">{T("components.coordinator.CoordinatorConversationTasksPanel.createdFromThisConversation")}</p></div>
    <ToolbarSearch query={query} onQueryChange={setQuery} label={T("components.coordinator.CoordinatorConversationTasksPanel.searchConversationTasks")} placeholder={T("components.coordinator.CoordinatorConversationTasksPanel.searchTasksOrIds")} />
    <div className="flex flex-wrap gap-2">
      <NativeSelect value={status} onChange={event => setStatus(event.target.value)} aria-label={T("components.coordinator.CoordinatorConversationTasksPanel.filterConversationTasksBy")} className="w-auto"><option value="">{T("components.coordinator.CoordinatorConversationTasksPanel.allStatuses")}</option><option value="todo">{T("components.coordinator.CoordinatorConversationTasksPanel.readyToStart")}</option><option value="in_progress">{T("components.coordinator.CoordinatorConversationTasksPanel.inProgress")}</option><option value="in_review">{T("components.coordinator.CoordinatorConversationTasksPanel.needsReview")}</option><option value="blocked">{T("components.coordinator.CoordinatorConversationTasksPanel.blocked")}</option><option value="done">{T("components.coordinator.CoordinatorConversationTasksPanel.done")}</option><option value="cancelled">{T("components.coordinator.CoordinatorConversationTasksPanel.cancelled")}</option></NativeSelect>
      <NativeSelect value={sort} onChange={event => setSort(event.target.value)} aria-label={T("components.coordinator.CoordinatorConversationTasksPanel.sortConversationTasks")} className="w-auto"><option value="newest">{T("components.coordinator.CoordinatorConversationTasksPanel.newestFirst")}</option><option value="oldest">{T("components.coordinator.CoordinatorConversationTasksPanel.oldestFirst")}</option><option value="title">{T("components.coordinator.CoordinatorConversationTasksPanel.title")}</option></NativeSelect>
    </div>
    {waiting && <p role="status" className="text-sm text-muted-foreground">{T("components.coordinator.CoordinatorConversationTasksPanel.loadingTasks")}</p>}
    {(tasksView.kind === "error") && <div role="alert" className="space-y-2"><p className="text-sm">{T("components.coordinator.CoordinatorConversationTasksPanel.tasksCouldnTLoad")}</p><Button variant="outline" onClick={() => void tasks.refetch()}>{T("components.coordinator.CoordinatorConversationTasksPanel.retry")}</Button></div>}
    <div className="space-y-3">{visible.map(task => <div key={task.id} className="overflow-hidden rounded-xl border border-border bg-card"><CoordinatorCreatedTaskLink task={task} /></div>)}</div>
    {!waiting && !(tasksView.kind === "error") && !visible.length && <p className="py-4 text-sm text-muted-foreground">{query || status ? T("components.coordinator.CoordinatorConversationTasksPanel.noLoadedTasksMatch") : T("components.coordinator.CoordinatorConversationTasksPanel.tasksCreatedFromThis")}</p>}
    {tasks.hasNextPage && <Button variant="outline" disabled={tasks.isFetchingNextPage} onClick={() => void tasks.fetchNextPage()}>{tasks.isFetchingNextPage ? T("components.coordinator.CoordinatorConversationTasksPanel.loading") : T("components.coordinator.CoordinatorConversationTasksPanel.loadMoreTasks")}</Button>}
  </section>;
}
