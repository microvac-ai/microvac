import { useMemo, type CSSProperties } from "react";
import { Folder, GitBranch, GitBranchPlus, Monitor } from "lucide-react";
import type { ExecutionWorkspaceSummary } from "@paperclipai/shared";
import { SearchableSelect, type SearchableSelectOption } from "@/components/SearchableSelect";
import { orderReusableExecutionWorkspaces } from "@/lib/reusable-execution-workspaces";
import { t as T } from "@/i18n";

interface WorktreeOption extends SearchableSelectOption {
  mode: string;
  workspaceId?: string;
  description: string;
}

interface ComposerWorktreePickerProps {
  mode: string;
  workspaceId: string;
  workspaces: readonly ExecutionWorkspaceSummary[];
  onChange: (mode: string, workspaceId: string) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  disabled?: boolean;
  mobile?: boolean;
  contentStyle?: CSSProperties;
  selectedWorkspaceLabel?: string;
}

const MODE_OPTIONS: WorktreeOption[] = [
  { key: "isolated_workspace", value: "isolated_workspace", mode: "isolated_workspace", get label() { return T("components.taskChat.ComposerWorktreePicker.newWorktree"); }, get description() { return T("components.taskChat.ComposerWorktreePicker.startInAnIsolated"); } },
  { key: "shared_workspace", value: "shared_workspace", mode: "shared_workspace", get label() { return T("components.taskChat.ComposerWorktreePicker.projectWorkspace"); }, get description() { return T("components.taskChat.ComposerWorktreePicker.useTheProjectS"); } },
  { key: "operator_branch", value: "operator_branch", mode: "operator_branch", get label() { return T("components.taskChat.ComposerWorktreePicker.newBranch"); }, get description() { return T("components.taskChat.ComposerWorktreePicker.createABranchIn"); } },
  { key: "agent_default", value: "agent_default", mode: "agent_default", get label() { return T("components.taskChat.ComposerWorktreePicker.agentDefault"); }, get description() { return T("components.taskChat.ComposerWorktreePicker.letTheAgentChoose"); } },
  { key: "inherit", value: "inherit", mode: "inherit", get label() { return T("components.taskChat.ComposerWorktreePicker.projectDefault"); }, get description() { return T("components.taskChat.ComposerWorktreePicker.useTheProjectS2"); } },
];

/** Reuses the searchable selector and the existing workspace recency ordering. */
export function ComposerWorktreePicker({
  mode, workspaceId, workspaces, onChange, loading, error, onRetry,
  disabled, mobile, contentStyle, selectedWorkspaceLabel,
}: ComposerWorktreePickerProps) {
  const groups = useMemo(() => [
    { id: "new", options: [MODE_OPTIONS[0]!] },
    {
      id: "reuse", label: T("components.taskChat.ComposerWorktreePicker.reuseAWorktree"),
      options: orderReusableExecutionWorkspaces(workspaces).map((workspace): WorktreeOption => ({
        key: `reuse:${workspace.id}`, value: `reuse:${workspace.id}`,
        workspaceId: workspace.id, mode: "reuse_existing", label: workspace.name,
        description: workspace.branchName ?? T("components.taskChat.ComposerWorktreePicker.existingWorkspace"),
        searchText: `${workspace.branchName ?? ""} ${workspace.id}`,
      })),
    },
    {
      id: "other", label: T("components.taskChat.ComposerWorktreePicker.otherOptions"),
      options: MODE_OPTIONS.filter((option) => option.mode === "shared_workspace"
        || (option.mode !== "isolated_workspace" && option.mode === mode)),
    },
  ], [mode, workspaces]);

  const value = mode === "reuse_existing" ? `reuse:${workspaceId}` : mode;
  return (
    <SearchableSelect<string, WorktreeOption>
      value={value}
      groups={groups}
      onValueChange={(_, option) => onChange(option.mode, option.workspaceId ?? "")}
      placeholder={T("components.taskChat.ComposerWorktreePicker.worktrees")}
      triggerAriaLabel={T("components.taskChat.ComposerWorktreePicker.worktrees")}
      mobileTitle={T("components.taskChat.ComposerWorktreePicker.worktrees")}
      searchPlaceholder={T("components.taskChat.ComposerWorktreePicker.searchWorktrees")}
      emptyMessage={T("components.taskChat.ComposerWorktreePicker.noMatchingWorktrees")}
      disabled={disabled}
      modal={mobile}
      contentStyle={contentStyle}
      contentWidth="auto"
      className="min-w-0 flex-1 sm:flex-none sm:max-w-72"
      triggerClassName="h-8 gap-1.5 border-0 bg-transparent px-2 text-xs font-medium shadow-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-0"
      renderValue={(option) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <GitBranch className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            <span className="hidden text-muted-foreground sm:inline">{T("components.taskChat.ComposerWorktreePicker.worktrees2")} </span>
            {option?.label ?? selectedWorkspaceLabel ?? T("components.taskChat.ComposerWorktreePicker.selectWorktree")}
          </span>
        </span>
      )}
      renderOption={(option) => {
        const Icon = option.workspaceId ? GitBranch : option.mode === "isolated_workspace" ? GitBranchPlus
          : option.mode === "agent_default" ? Monitor : option.mode === "operator_branch" ? GitBranch : Folder;
        return (
          <>
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{option.label}</span>
              <span className="truncate text-xs text-muted-foreground">{option.description}</span>
            </span>
          </>
        );
      }}
      listFooter={loading || error || workspaces.length === 0 ? (
        <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground" role="status">
          {loading ? T("components.taskChat.ComposerWorktreePicker.loadingExistingWorktrees") : error ? (
            <span className="flex items-center justify-between gap-2">
              {T("components.taskChat.ComposerWorktreePicker.couldnTLoadWorktrees")}
              <button type="button" className="rounded px-2 py-1 text-foreground hover:bg-accent" onClick={onRetry}>{T("components.taskChat.ComposerWorktreePicker.retry")}</button>
            </span>
          ) : T("components.taskChat.ComposerWorktreePicker.noExistingWorktreesYet")}
        </div>
      ) : undefined}
    />
  );
}
