export interface ProjectFutureMilestone {
  id: string;
  companyId: string;
  projectId: string;
  label: string;
  dueApprox: string | null;
  position: number;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface CreateProjectFutureMilestoneRequest {
  label: string;
  dueApprox?: string | null;
}

export interface UpdateProjectFutureMilestoneRequest {
  label?: string;
  dueApprox?: string | null;
}

export interface ReorderProjectFutureMilestonesRequest {
  orderedIds: string[];
}
