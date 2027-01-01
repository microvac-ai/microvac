import type { Db } from "@paperclipai/db";
import { executionWorkspaces, projectWorkspaces } from "@paperclipai/db";
import { and, eq, inArray } from "drizzle-orm";
import { parseIssueExecutionWorkspaceSettings } from "../../services/execution-workspace-policy.js";

const ISSUE_WORKSPACE_AUDIT_FIELDS = new Set([
  "projectWorkspaceId",
  "executionWorkspaceId",
  "executionWorkspacePreference",
  "executionWorkspaceSettings",
]);

export function hasIssueWorkspaceAuditChange(previous: Record<string, unknown>) {
  return Object.keys(previous).some((key) =>
    ISSUE_WORKSPACE_AUDIT_FIELDS.has(key),
  );
}

function labelIssueWorkspaceMode(mode: string | null) {
  switch (mode) {
    case "shared_workspace":
      return "Project default";
    case "isolated_workspace":
      return "New isolated workspace";
    case "operator_branch":
      return "Operator branch";
    case "reuse_existing":
      return "Reuse existing workspace";
    case "agent_default":
      return "Agent default";
    case "inherit":
      return "Inherited workspace";
    default:
      return "No workspace";
  }
}

type IssueWorkspaceAuditInput = {
  projectWorkspaceId?: string | null;
  executionWorkspaceId?: string | null;
  executionWorkspacePreference?: string | null;
  executionWorkspaceSettings?: unknown;
};

type WorkspaceNameMaps = {
  projectWorkspaceNames: Map<string, string>;
  executionWorkspaceNames: Map<string, string>;
};

export function emptyWorkspaceNameMaps(): WorkspaceNameMaps {
  return {
    projectWorkspaceNames: new Map(),
    executionWorkspaceNames: new Map(),
  };
}

export function summarizeIssueWorkspaceForActivity(
  issue: IssueWorkspaceAuditInput,
  names: WorkspaceNameMaps,
) {
  const settings = parseIssueExecutionWorkspaceSettings(
    issue.executionWorkspaceSettings,
    { includeEnvironmentId: true },
  );
  const mode = settings?.mode ?? issue.executionWorkspacePreference ?? null;
  const executionWorkspaceId = issue.executionWorkspaceId ?? null;
  const projectWorkspaceId = issue.projectWorkspaceId ?? null;

  const label = (() => {
    if (executionWorkspaceId) {
      return (
        names.executionWorkspaceNames.get(executionWorkspaceId) ??
        `Workspace ${executionWorkspaceId.slice(0, 8)}`
      );
    }
    if (projectWorkspaceId) {
      return (
        names.projectWorkspaceNames.get(projectWorkspaceId) ??
        `Workspace ${projectWorkspaceId.slice(0, 8)}`
      );
    }
    return labelIssueWorkspaceMode(mode);
  })();

  return {
    label,
    projectWorkspaceId,
    executionWorkspaceId,
    mode,
  };
}

export async function buildIssueWorkspaceChangeActivityDetails(
  db: Db,
  companyId: string,
  previousIssue: IssueWorkspaceAuditInput,
  nextIssue: IssueWorkspaceAuditInput,
) {
  const projectWorkspaceIds = [
    previousIssue.projectWorkspaceId,
    nextIssue.projectWorkspaceId,
  ].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  const executionWorkspaceIds = [
    previousIssue.executionWorkspaceId,
    nextIssue.executionWorkspaceId,
  ].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );

  const [projectRows, executionRows] = await Promise.all([
    projectWorkspaceIds.length > 0
      ? db
          .select({ id: projectWorkspaces.id, name: projectWorkspaces.name })
          .from(projectWorkspaces)
          .where(
            and(
              eq(projectWorkspaces.companyId, companyId),
              inArray(projectWorkspaces.id, projectWorkspaceIds),
            ),
          )
      : Promise.resolve([]),
    executionWorkspaceIds.length > 0
      ? db
          .select({
            id: executionWorkspaces.id,
            name: executionWorkspaces.name,
          })
          .from(executionWorkspaces)
          .where(
            and(
              eq(executionWorkspaces.companyId, companyId),
              inArray(executionWorkspaces.id, executionWorkspaceIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  const names: WorkspaceNameMaps = {
    projectWorkspaceNames: new Map(
      projectRows.map((row) => [row.id, row.name]),
    ),
    executionWorkspaceNames: new Map(
      executionRows.map((row) => [row.id, row.name]),
    ),
  };

  return {
    from: summarizeIssueWorkspaceForActivity(previousIssue, names),
    to: summarizeIssueWorkspaceForActivity(nextIssue, names),
  };
}
