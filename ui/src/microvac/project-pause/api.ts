import type { Project, ProjectResumeBehaviour } from "@paperclipai/shared";
import { api } from "@/api/client";

/** Microvac ADR 0030: the pause actions of a project. */
export interface ProjectPauseResponse {
  project: Project;
  stoppedRunIds?: string[];
}

function path(projectId: string, action: "pause" | "snooze" | "resume") {
  return `/projects/${encodeURIComponent(projectId)}/${action}`;
}

export const projectPauseApi = {
  pause: (projectId: string, body: { note?: string; stopActiveRuns: boolean }) =>
    api.post<ProjectPauseResponse>(path(projectId, "pause"), body),
  snooze: (
    projectId: string,
    body: { resumeAt: string; resumeBehaviour?: ProjectResumeBehaviour; note?: string; stopActiveRuns: boolean },
  ) => api.post<ProjectPauseResponse>(path(projectId, "snooze"), body),
  resume: (projectId: string) => api.post<ProjectPauseResponse>(path(projectId, "resume"), {}),
};
