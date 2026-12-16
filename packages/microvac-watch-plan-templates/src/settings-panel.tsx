/**
 * Per-project watch plan templates editor (MON-1817, ADR 0037 "Templates"):
 * lists, creates, edits, deletes and marks a project's default template,
 * through `GET/POST/PATCH/DELETE /api/projects/:projectId/watch-plan-templates`
 * (MON-1769). Lives in Settings › Plugins › Watch plan templates
 * (`microvac.plugin-settings` slot); only the board reaches this panel, and
 * the server also refuses an agent actor's write regardless.
 */
import { useEffect, useMemo, useState } from "react";
import { useT } from "./i18n.js";
import {
  buildChecksPayload,
  CHECK_TYPES,
  emptyCheckDraft,
  moveCheck,
  specToCheckDraft,
  templatePath,
  templatesPath,
  type CheckDraft,
  type CheckSpec,
  type CheckType,
} from "./template-model.js";
import { api, Button, Checkbox, Input, Label, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";

interface ProjectRow {
  id: string;
  name: string;
  archivedAt?: string | null;
}

interface WatchPlanTemplate {
  id: string;
  name: string;
  checks: CheckSpec[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TemplatesResponse {
  templates: WatchPlanTemplate[];
}

interface TemplateForm {
  templateId: string | null;
  name: string;
  isDefault: boolean;
  checks: CheckDraft[];
}

const SELECT_CLASS = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";

function newForm(): TemplateForm {
  return { templateId: null, name: "", isDefault: false, checks: [emptyCheckDraft("pr_ci")] };
}

function editForm(template: WatchPlanTemplate): TemplateForm {
  return {
    templateId: template.id,
    name: template.name,
    isDefault: template.isDefault,
    checks: template.checks.map((check) => specToCheckDraft(check)),
  };
}

function checkTypeLabel(t: (key: string) => string, type: CheckType): string {
  const key = {
    pr_ci: "checkTypePrCi",
    pr_merge: "checkTypePrMerge",
    workflow_on_sha: "checkTypeWorkflowOnSha",
    npm_version: "checkTypeNpmVersion",
    http_content_match: "checkTypeHttpContentMatch",
    external_service: "checkTypeExternalService",
  }[type];
  return t(key);
}

function CheckFields({
  draft,
  onChange,
  t,
}: {
  draft: CheckDraft;
  onChange: (patch: Partial<CheckDraft>) => void;
  t: (key: string, values?: Record<string, unknown>) => string;
}) {
  const text = (field: keyof CheckDraft, label: string) => (
    <Label className="flex flex-col gap-1 text-xs">
      {label}
      <Input
        value={draft[field] as string}
        onChange={(event: { target: { value: string } }) => onChange({ [field]: event.target.value } as Partial<CheckDraft>)}
      />
    </Label>
  );
  switch (draft.type) {
    case "pr_ci":
      return (
        <div className="flex flex-wrap gap-2">
          {text("maxAttempts", t("maxAttempts"))}
          {text("timeoutAt", t("timeoutAt"))}
        </div>
      );
    case "pr_merge":
      return null;
    case "workflow_on_sha":
      return (
        <div className="flex flex-wrap gap-2">
          {text("workflowName", t("workflowName"))}
          {text("branch", t("branch"))}
          {text("appearTimeoutMs", t("appearTimeoutMs"))}
          {text("completeTimeoutMs", t("completeTimeoutMs"))}
          {text("intervalMs", t("intervalMs"))}
        </div>
      );
    case "npm_version":
      return (
        <div className="flex flex-wrap gap-2">
          {text("package", t("package"))}
          {text("distTag", t("distTag"))}
          {text("tagPrefix", t("tagPrefix"))}
          {text("versionTimeoutMs", t("versionTimeoutMs"))}
          {text("intervalMs", t("intervalMs"))}
        </div>
      );
    case "http_content_match":
      return (
        <div className="flex flex-wrap gap-2">
          {text("url", t("url"))}
          <Label className="flex flex-col gap-1 text-xs">
            {t("matchType")}
            <select
              className={SELECT_CLASS}
              value={draft.matchType}
              onChange={(event) => onChange({ matchType: event.target.value as "literal" | "regex" })}
            >
              <option value="literal">{t("matchLiteral")}</option>
              <option value="regex">{t("matchRegex")}</option>
            </select>
          </Label>
          {text("matchPattern", t("matchPattern"))}
          {text("matchHeader", t("matchHeader"))}
          <Label className="flex items-center gap-2 text-xs">
            <Checkbox checked={draft.matchNegate} onCheckedChange={(value: boolean) => onChange({ matchNegate: value === true })} />
            {t("matchNegate")}
          </Label>
          {text("maxAttempts", t("maxAttempts"))}
          {text("timeoutAt", t("timeoutAt"))}
        </div>
      );
    case "external_service":
      return (
        <div className="flex flex-wrap gap-2">
          {text("serviceName", t("serviceName"))}
          {text("notes", t("notes"))}
        </div>
      );
  }
}

function TemplateEditor({
  form,
  onChange,
  onCancel,
  onSave,
  saving,
  error,
  t,
}: {
  form: TemplateForm;
  onChange: (next: TemplateForm) => void;
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  error: string | null;
  t: (key: string, values?: Record<string, unknown>) => string;
}) {
  const updateCheck = (index: number, patch: Partial<CheckDraft>) =>
    onChange({ ...form, checks: form.checks.map((check, at) => (at === index ? { ...check, ...patch } : check)) });

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4" data-testid="template-editor">
      <Label className="flex flex-col gap-1">
        {t("name")}
        <Input value={form.name} onChange={(event: { target: { value: string } }) => onChange({ ...form, name: event.target.value })} />
      </Label>
      <Label className="flex items-center gap-2">
        <Checkbox checked={form.isDefault} onCheckedChange={(value: boolean) => onChange({ ...form, isDefault: value === true })} />
        {t("isDefault")}
      </Label>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">{t("checks")}</h4>
        {form.checks.map((check, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-md border border-border p-2" data-testid="check-row">
            <div className="flex items-center gap-2">
              <select
                className={SELECT_CLASS}
                value={check.type}
                onChange={(event) => updateCheck(index, emptyCheckDraft(event.target.value as CheckType))}
              >
                {CHECK_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {checkTypeLabel(t, type)}
                  </option>
                ))}
              </select>
              <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => onChange({ ...form, checks: moveCheck(form.checks, index, -1) })}>
                {t("moveUp")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={index === form.checks.length - 1}
                onClick={() => onChange({ ...form, checks: moveCheck(form.checks, index, 1) })}
              >
                {t("moveDown")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange({ ...form, checks: form.checks.filter((_, at) => at !== index) })}
              >
                {t("removeCheck")}
              </Button>
            </div>
            <CheckFields draft={check} onChange={(patch) => updateCheck(index, patch)} t={t} />
          </div>
        ))}
        <div>
          <Button variant="outline" size="sm" onClick={() => onChange({ ...form, checks: [...form.checks, emptyCheckDraft("pr_ci")] })}>
            {t("addCheck")}
          </Button>
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" disabled={saving} onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button disabled={saving} onClick={onSave}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
    </section>
  );
}

export function WatchPlanTemplatesPanel() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [projectId, setProjectId] = useState<string | null>(null);
  const projectsQuery = useQuery<ProjectRow[]>({
    queryKey: ["microvac", "watch-plan-templates", "projects", companyId],
    queryFn: () => api.get<ProjectRow[]>(`/companies/${companyId}/projects`),
    enabled: Boolean(companyId),
  });
  const projects = useMemo(() => (projectsQuery.data ?? []).filter((project) => !project.archivedAt), [projectsQuery.data]);
  useEffect(() => {
    if (!projectId && projects.length > 0) setProjectId(projects[0]!.id);
  }, [projects, projectId]);

  const templatesKey = ["microvac", "watch-plan-templates", projectId];
  const templatesQuery = useQuery<TemplatesResponse>({
    queryKey: templatesKey,
    queryFn: () => api.get<TemplatesResponse>(templatesPath(projectId!)),
    enabled: Boolean(projectId),
  });

  const [form, setForm] = useState<TemplateForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  if (!companyId) return <p className="text-sm text-muted-foreground">{t("selectCompany")}</p>;
  if (projectsQuery.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("loadError", { error: String((projectsQuery.error as Error).message ?? projectsQuery.error) })}
      </p>
    );
  }
  if (!projectsQuery.data) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (projects.length === 0) return <p className="text-sm text-muted-foreground">{t("noProjects")}</p>;

  const save = async () => {
    if (!form || !projectId) return;
    const payload = buildChecksPayload(form.checks);
    if ("error" in payload) {
      setFormError(payload.error);
      return;
    }
    if (!form.name.trim()) {
      setFormError(t("name"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const body = { name: form.name.trim(), checks: payload.checks, isDefault: form.isDefault };
      if (form.templateId) await api.patch(templatePath(projectId, form.templateId), body);
      else await api.post(templatesPath(projectId), body);
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t("save"), tone: "success" });
      setForm(null);
    } catch (error) {
      setFormError(String((error as Error).message ?? error));
    } finally {
      setSaving(false);
    }
  };

  const setDefault = async (template: WatchPlanTemplate) => {
    if (!projectId) return;
    try {
      await api.patch(templatePath(projectId, template.id), { isDefault: true });
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t("setDefault"), tone: "success" });
    } catch (error) {
      toast({ title: t("saveError", { error: String((error as Error).message ?? error) }), tone: "error" });
    }
  };

  const remove = async (template: WatchPlanTemplate) => {
    if (!projectId) return;
    if (!window.confirm(t("deleteConfirm", { name: template.name }))) return;
    try {
      await api.delete(templatePath(projectId, template.id));
      await queryClient.invalidateQueries({ queryKey: templatesKey });
      toast({ title: t("delete"), tone: "success" });
    } catch (error) {
      toast({ title: t("deleteError", { error: String((error as Error).message ?? error) }), tone: "error" });
    }
  };

  const templates = templatesQuery.data?.templates ?? [];

  return (
    <section className="flex flex-col gap-4" aria-label={t("section")}>
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <Label className="flex flex-col gap-1 max-w-sm">
        {t("project")}
        <select className={SELECT_CLASS} value={projectId ?? ""} onChange={(event) => { setProjectId(event.target.value); setForm(null); }}>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </Label>

      {templatesQuery.error ? (
        <p role="alert" className="text-sm text-destructive">
          {t("loadError", { error: String((templatesQuery.error as Error).message ?? templatesQuery.error) })}
        </p>
      ) : !templatesQuery.data ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : (
        <div className="flex flex-col gap-2" data-testid="templates-list">
          {templates.length === 0 ? <p className="text-sm text-muted-foreground">{t("noTemplates")}</p> : null}
          {templates.map((template) => (
            <div key={template.id} className="flex items-center justify-between gap-2 rounded-md border border-border p-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{template.name}</span>
                {template.isDefault ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t("default")}</span>
                ) : null}
                <span className="text-xs text-muted-foreground">{t("checksCount", { count: String(template.checks.length) })}</span>
              </div>
              <div className="flex items-center gap-2">
                {!template.isDefault ? (
                  <Button variant="ghost" size="sm" onClick={() => void setDefault(template)}>
                    {t("setDefault")}
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => { setForm(editForm(template)); setFormError(null); }}>
                  {t("edit")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void remove(template)}>
                  {t("delete")}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {form ? (
        <TemplateEditor
          form={form}
          onChange={setForm}
          onCancel={() => setForm(null)}
          onSave={() => void save()}
          saving={saving}
          error={formError}
          t={t}
        />
      ) : (
        <div>
          <Button onClick={() => { setForm(newForm()); setFormError(null); }}>{t("newTemplate")}</Button>
        </div>
      )}
    </section>
  );
}
