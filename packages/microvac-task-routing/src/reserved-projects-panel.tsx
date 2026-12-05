/**
 * An agent's reserved projects (ADR 0021), on the agent page
 * (`microvac.agent-settings` slot): the projects it works on, kept in the
 * plugin's store (`GET/PUT …/task-routing/agents/:agentId/reserved-projects`).
 */
import { useEffect, useState } from "react";
import { useT } from "./i18n.js";
import { reservedProjectsPath, toggleProject, type ReservedProjectsResponse } from "./settings-model.js";
import { api, Button, Checkbox, Label, useQuery, useQueryClient, useToast } from "@microvac/ui";

interface ProjectRow {
  id: string;
  name: string;
  status?: string;
  archivedAt?: string | null;
}

export interface ReservedProjectsPanelProps {
  companyId: string;
  agentId: string;
  agentName: string;
}

export function ReservedProjectsPanel({ companyId, agentId, agentName }: ReservedProjectsPanelProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = ["microvac", "task-routing", "reserved-projects", companyId, agentId];
  const query = useQuery<ReservedProjectsResponse>({
    queryKey: key,
    queryFn: () => api.get<ReservedProjectsResponse>(reservedProjectsPath(companyId, agentId)),
  });
  const projectsQuery = useQuery<ProjectRow[]>({
    queryKey: ["microvac", "task-routing", "projects", companyId],
    queryFn: () => api.get<ProjectRow[]>(`/companies/${companyId}/projects`),
  });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (query.data) setDraft(query.data.projectIds);
  }, [query.data]);

  const error = query.error ?? projectsQuery.error;
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("reserved.loadError", { error: String((error as Error).message ?? error) })}
      </p>
    );
  }
  if (!draft || !query.data || !projectsQuery.data) return <p className="text-sm text-muted-foreground">{t("reserved.loading")}</p>;
  const readOnly = !query.data.canManage;
  // Archived projects stay listed while reserved, so they can be removed.
  const projects = projectsQuery.data.filter((project) => !project.archivedAt || draft.includes(project.id));
  const dirty = draft.join("\n") !== query.data.projectIds.join("\n");

  const save = async () => {
    setSaving(true);
    try {
      await api.put(reservedProjectsPath(companyId, agentId), { projectIds: draft });
      await queryClient.invalidateQueries({ queryKey: key });
      toast({ title: t("reserved.saved"), tone: "success" });
    } catch (failure) {
      toast({ title: t("reserved.notSaved"), body: String((failure as Error).message ?? failure), tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-label={t("reserved.section")}>
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{t("reserved.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("reserved.description", { agent: agentName })}</p>
        {!query.data.enabled ? <p className="text-sm text-muted-foreground">{t("reserved.disabled")}</p> : null}
        {readOnly ? <p className="text-sm text-muted-foreground">{t("reserved.readOnly")}</p> : null}
      </div>
      <div className="flex flex-col gap-2" data-testid="reserved-projects">
        {projects.map((project) => (
          <Label key={project.id} className="flex items-center gap-2">
            <Checkbox
              checked={draft.includes(project.id)}
              disabled={readOnly}
              onCheckedChange={() => setDraft(toggleProject(draft, project.id))}
            />
            {project.name}
          </Label>
        ))}
        {draft.length === 0 ? <p className="text-sm text-muted-foreground">{t("reserved.any")}</p> : null}
      </div>
      {readOnly ? null : (
        <div className="flex items-center justify-end gap-2">
          <Button disabled={saving || !dirty} onClick={() => void save()}>
            {saving ? t("reserved.saving") : t("reserved.save")}
          </Button>
        </div>
      )}
    </section>
  );
}
