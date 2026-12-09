export type ProjectHermesSummaryStatus = "idle" | "generating" | "ready" | "failed";

export interface ProjectHermesSummary {
  id: string;
  companyId: string;
  projectId: string;
  content: string | null;
  status: ProjectHermesSummaryStatus;
  failureReason: string | null;
  generatingIssueId: string | null;
  lastGeneratedAt: Date | string | null;
  lastGeneratedByAgentId: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface ProjectHermesSummaryGeneratingIssueRef {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  assigneeAgentId: string | null;
}

export interface GetProjectHermesSummaryResponse {
  summary: ProjectHermesSummary | null;
  generatingIssue: ProjectHermesSummaryGeneratingIssueRef | null;
}

export interface GenerateProjectHermesSummaryResponse {
  summary: ProjectHermesSummary;
  generatingIssue: ProjectHermesSummaryGeneratingIssueRef;
  alreadyGenerating: boolean;
}

// Written by the Hermes agent assigned as the project's `leadAgentId`, never
// by the native built-in `summarizer` (see services/project-hermes-summaries.ts
// assertHermesSummaryWriter — D023, MON-1248/MON-1253). This is a channel
// distinct from `summary_slots`.
export interface WriteProjectHermesSummaryRequest {
  content: string;
  generatingIssueId?: string | null;
}

export type WriteProjectHermesSummaryResponse = ProjectHermesSummary;
