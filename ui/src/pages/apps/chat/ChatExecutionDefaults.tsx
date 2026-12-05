import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChatExecutionDefaults as Defaults, TaskWorkspaceSelection } from "@paperclipai/shared";
import { executionWorkspacesApi } from "@/api/execution-workspaces";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { companyProjectsQuery } from "@/lib/company-projects-query";
import { t as T } from "@/i18n";

function selectionKey(value: TaskWorkspaceSelection | null | undefined): string {
  if (value === undefined) return "inherit";
  if (value === null) return "clear";
  if (value.kind === "task_directory") return "task";
  if (value.kind === "existing") return `existing:${value.workspaceId}`;
  return `source:${value.projectWorkspaceId}:${value.mode}`;
}

export function ChatExecutionDefaults({ companyId, value, resource = false, onSave }: {
  companyId: string;
  value: Defaults | null | undefined;
  resource?: boolean;
  onSave: (defaults: Defaults | null) => Promise<void>;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Defaults | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFrom, setSavedFrom] = useState<string | null>(null);
  const projects = useQuery({ ...companyProjectsQuery(companyId) });
  const workspaces = useQuery({
    queryKey: ["channel-workspace-choices", companyId],
    queryFn: () => executionWorkspacesApi.listSummaries(companyId, { selectableForTask: true }),
  });
  const current = draft ?? value ?? {};
  const valueKey = JSON.stringify(value ?? {});
  const saved = savedFrom !== null;
  // Keep the accepted selections until the parent publishes refreshed defaults.
  useEffect(() => {
    if (savedFrom !== null && savedFrom !== valueKey) setDraft(null);
  }, [savedFrom, valueKey]);
  const projectValue = current.projectId === undefined ? "inherit" : current.projectId ?? "none";
  const workspaceValue = selectionKey(current.workspace);
  const choices = new Map<string, TaskWorkspaceSelection>();
  choices.set("task", { kind: "task_directory" });
  for (const project of projects.data ?? []) {
    for (const source of project.workspaces ?? []) {
      for (const mode of ["managed_isolated", "shared"] as const) {
        choices.set(`source:${source.id}:${mode}`, { kind: "configured_source", projectWorkspaceId: source.id, mode });
      }
    }
  }
  for (const workspace of workspaces.data ?? []) {
    choices.set(`existing:${workspace.id}`, { kind: "existing", workspaceId: workspace.id });
  }
  const dirty = !saved && JSON.stringify(current) !== valueKey;
  const change = (next: Defaults) => { setDraft(next); setSavedFrom(null); setError(null); };
  return <form className="space-y-3" aria-labelledby={`${id}-title`} onSubmit={async (event) => {
    event.preventDefault();
    if (pending || !dirty) return;
    setPending(true); setError(null); setSavedFrom(null);
    try { await onSave(Object.keys(current).length ? current : null); setSavedFrom(valueKey); }
    catch (cause) { setError(cause instanceof Error ? cause.message : T("pages.apps.chat.ChatExecutionDefaults.couldnTSaveTask")); }
    finally { setPending(false); }
  }}>
    <div className="space-y-1">
      <h3 id={`${id}-title`} className="text-sm font-semibold">{T("pages.apps.chat.ChatExecutionDefaults.taskDefaults")}</h3>
      <p className="text-sm text-muted-foreground">{T("pages.apps.chat.ChatExecutionDefaults.appliesToNewConversations")}</p>
    </div>
    {(projects.isError || workspaces.isError) && <p role="alert" className="text-sm text-destructive">{T("pages.apps.chat.ChatExecutionDefaults.couldnTLoadAvailable")} <button type="button" className="underline" onClick={() => { void projects.refetch(); void workspaces.refetch(); }}>{T("pages.apps.chat.ChatExecutionDefaults.tryAgain")}</button></p>}
    <div className="space-y-2">
      <label htmlFor={`${id}-project`} className="text-sm font-medium">{T("pages.apps.chat.ChatExecutionDefaults.project")}</label>
      <NativeSelect id={`${id}-project`} value={projectValue} disabled={pending || projects.isPending} onChange={(event) => {
        const { projectId: _previous, ...rest } = current;
        change(event.target.value === "inherit" ? rest : { ...rest, projectId: event.target.value === "none" ? null : event.target.value });
      }}>
        <option value="inherit">{resource ? T("pages.apps.chat.ChatExecutionDefaults.useConnectionDefaults") : T("pages.apps.chat.ChatExecutionDefaults.useTaskDefaults")}</option>
        <option value="none">{T("pages.apps.chat.ChatExecutionDefaults.noProject")}</option>
        {current.projectId && !projects.data?.some((project) => project.id === current.projectId) && <option value={current.projectId}>{T("pages.apps.chat.ChatExecutionDefaults.savedProjectUnavailable")}</option>}
        {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </NativeSelect>
    </div>
    <div className="space-y-2">
      <label htmlFor={`${id}-workspace`} className="text-sm font-medium">{T("pages.apps.chat.ChatExecutionDefaults.workspace")}</label>
      <NativeSelect id={`${id}-workspace`} value={workspaceValue} disabled={pending || projects.isPending || workspaces.isPending} onChange={(event) => {
        const key = event.target.value;
        const { workspace: _previous, ...rest } = current;
        if (key === "inherit") change(rest);
        else if (key === "clear") change({ ...rest, workspace: null });
        else { const workspace = choices.get(key); if (workspace) change({ ...rest, workspace }); }
      }}>
        <option value="inherit">{resource ? T("pages.apps.chat.ChatExecutionDefaults.useConnectionDefaults") : T("pages.apps.chat.ChatExecutionDefaults.useProjectOrTask")}</option>
        {resource && <option value="clear">{T("pages.apps.chat.ChatExecutionDefaults.useProjectOrTask")}</option>}
        {!resource && workspaceValue === "clear" && <option value="clear">{T("pages.apps.chat.ChatExecutionDefaults.useProjectOrTask")}</option>}
        <option value="task">{T("pages.apps.chat.ChatExecutionDefaults.taskFilesSeparateFolder")}</option>
        {current.workspace && !choices.has(workspaceValue) && <option value={workspaceValue}>{T("pages.apps.chat.ChatExecutionDefaults.savedWorkspaceUnavailable")}</option>}
        {(projects.data ?? []).filter((project) => project.workspaces?.length).map((project) => <optgroup key={project.id} label={project.name}>
          {project.workspaces.flatMap((source) => [
            <option key={`${source.id}:isolated`} value={`source:${source.id}:managed_isolated`}>{T("pages.apps.chat.ChatExecutionDefaults.nameIsolatedCheckout", { name: source.name })}</option>,
            <option key={`${source.id}:shared`} value={`source:${source.id}:shared`}>{T("pages.apps.chat.ChatExecutionDefaults.nameSharedFolder", { name: source.name })}</option>,
          ])}
        </optgroup>)}
        {(workspaces.data?.length ?? 0) > 0 && <optgroup label={T("pages.apps.chat.ChatExecutionDefaults.existingWorkspaces")}>{workspaces.data!.map((workspace) => <option key={workspace.id} value={`existing:${workspace.id}`}>{workspace.name}</option>)}</optgroup>}
      </NativeSelect>
      <p className="text-xs text-muted-foreground">{T("pages.apps.chat.ChatExecutionDefaults.projectAndWorkspaceAccess")}</p>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex items-center justify-between gap-3">
      <div>{dirty ? <Button type="button" variant="ghost" disabled={pending} onClick={() => { setDraft(null); setError(null); }}>{T("pages.apps.chat.ChatExecutionDefaults.cancel")}</Button> : saved ? <span role="status" className="text-sm text-muted-foreground">{T("pages.apps.chat.ChatExecutionDefaults.savedForNewTasks")}</span> : null}</div>
      <Button type="submit" disabled={!dirty || pending}>{pending ? T("pages.apps.chat.ChatExecutionDefaults.saving") : T("pages.apps.chat.ChatExecutionDefaults.saveDefaults")}</Button>
    </div>
  </form>;
}
