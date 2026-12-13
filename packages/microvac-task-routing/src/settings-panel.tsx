/**
 * The per-company task routing settings (`GET/PUT
 * /companies/:companyId/microvac/task-routing`): on/off, thresholds, what to
 * do on hesitation, project routing, the decision order, reserved projects and the model allowlist.
 */
import { useEffect, useState } from "react";
import { useT } from "./i18n.js";
import { cleanSettings, settingsPath, toggleEntryAgent, type AllowlistEntry, type TaskRoutingSettings } from "./settings-model.js";
import { api, Button, Checkbox, Input, Label, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";

interface SettingsResponse {
  settings: TaskRoutingSettings;
  canManage: boolean;
}

interface AgentRow {
  id: string;
  name: string;
  status: string;
}

const SELECT_CLASS = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";

export function TaskRoutingSettingsPanel() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const query = useQuery<SettingsResponse>({
    queryKey: ["microvac", "task-routing", companyId],
    queryFn: () => api.get<SettingsResponse>(settingsPath(companyId!)),
    enabled: Boolean(companyId),
  });
  const agentsQuery = useQuery<AgentRow[]>({
    queryKey: ["microvac", "task-routing", "agents", companyId],
    queryFn: () => api.get<AgentRow[]>(`/companies/${companyId}/agents`),
    enabled: Boolean(companyId),
  });
  const [draft, setDraft] = useState<TaskRoutingSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (query.data) setDraft(query.data.settings);
  }, [query.data]);

  if (!companyId) return <p className="text-sm text-muted-foreground">{t("selectCompany")}</p>;
  if (query.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("loadError", { error: String((query.error as Error).message ?? query.error) })}
      </p>
    );
  }
  if (!draft || !query.data) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  const readOnly = !query.data.canManage;
  const activeAgents = (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated");
  const update = (patch: Partial<TaskRoutingSettings>) => setDraft({ ...draft, ...patch });
  const updateEntry = (index: number, patch: Partial<AllowlistEntry>) =>
    update({ allowlist: draft.allowlist.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });

  const save = async () => {
    setSaving(true);
    try {
      await api.put(settingsPath(companyId), cleanSettings(draft));
      await queryClient.invalidateQueries({ queryKey: ["microvac", "task-routing", companyId] });
      toast({ title: t("saved"), tone: "success" });
    } catch (error) {
      toast({ title: t("notSaved"), body: String((error as Error).message ?? error), tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-4" aria-label={t("section")}>
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("description")}
        </p>
        {readOnly ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      </div>
      <Label className="flex items-center gap-2">
        <Checkbox checked={draft.enabled} disabled={readOnly} onCheckedChange={(value: boolean) => update({ enabled: value === true })} />
        {t("enabled")}
      </Label>
      <Label className="flex items-center gap-2">
        <Checkbox
          checked={draft.projectRouting}
          disabled={readOnly}
          onCheckedChange={(value: boolean) => update({ projectRouting: value === true })}
        />
        {t("projectRouting")}
      </Label>
      <Label className="flex items-center gap-2">
        <Checkbox
          checked={draft.routeModelForAssigned !== false}
          disabled={readOnly}
          onCheckedChange={(value: boolean) => update({ routeModelForAssigned: value === true })}
        />
        {t("routeModelForAssigned")}
      </Label>
      <Label className="flex items-center gap-2">
        <Checkbox
          checked={draft.reservedProjects !== false}
          disabled={readOnly}
          onCheckedChange={(value: boolean) => update({ reservedProjects: value === true })}
        />
        {t("reservedProjects")}
      </Label>
      <div className="flex flex-wrap gap-4">
        <Label className="flex flex-col gap-1">
          {t("minProbability")}
          <Input
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={draft.minProbability}
            disabled={readOnly}
            onChange={(event: { target: { value: string } }) => update({ minProbability: Number(event.target.value) })}
          />
        </Label>
        <Label className="flex flex-col gap-1">
          {t("minMargin")}
          <Input
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={draft.minMargin}
            disabled={readOnly}
            onChange={(event: { target: { value: string } }) => update({ minMargin: Number(event.target.value) })}
          />
        </Label>
      </div>
      <Label className="flex flex-col gap-1">
        {t("decisionOrder")}
        <select
          className={SELECT_CLASS}
          value={draft.decisionOrder ?? "project-first"}
          disabled={readOnly}
          onChange={(event) => update({ decisionOrder: event.target.value as NonNullable<TaskRoutingSettings["decisionOrder"]> })}
        >
          <option value="project-first">{t("decisionOrderProjectFirst")}</option>
          <option value="together">{t("decisionOrderTogether")}</option>
        </select>
      </Label>
      <div className="flex flex-wrap items-end gap-4">
        <Label className="flex flex-col gap-1">
          {t("hesitation")}
          <select
            className={SELECT_CLASS}
            value={draft.hesitation}
            disabled={readOnly}
            onChange={(event) => update({ hesitation: event.target.value as TaskRoutingSettings["hesitation"] })}
          >
            <option value="decision-card">{t("hesitationCard")}</option>
            <option value="fallback-agent">{t("hesitationFallback")}</option>
          </select>
        </Label>
        {draft.hesitation === "fallback-agent" ? (
          <Label className="flex flex-col gap-1">
            {t("fallbackAgent")}
            <select
              className={SELECT_CLASS}
              value={draft.fallbackAgentId ?? ""}
              disabled={readOnly}
              onChange={(event) => update({ fallbackAgentId: event.target.value || null })}
            >
              <option value="">{t("chooseAgent")}</option>
              {(agentsQuery.data ?? [])
                .filter((agent) => agent.status !== "terminated")
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
            </select>
          </Label>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">{t("allowlist")}</h4>
        <p className="text-sm text-muted-foreground">
          {t("allowlistHint")}
        </p>
        {draft.allowlist.map((entry, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2" data-testid="allowlist-row">
            <Input
              aria-label={t("model")}
              placeholder={t("model")}
              value={entry.model}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { model: event.target.value })}
            />
            <Input
              aria-label={t("effort")}
              placeholder={t("effortPlaceholder")}
              value={entry.effort ?? ""}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { effort: event.target.value })}
            />
            <Input
              aria-label={t("whenToUse")}
              placeholder={t("whenToUse")}
              value={entry.whenToUse ?? ""}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { whenToUse: event.target.value })}
            />
            <details className="relative text-sm" data-testid="allowlist-agents">
              <summary className="cursor-pointer select-none text-muted-foreground">
                {entry.agentIds && entry.agentIds.length > 0
                  ? t("entryAgentsSome", { count: String(entry.agentIds.length) })
                  : t("entryAgentsAll")}
              </summary>
              <div className="absolute z-10 mt-1 flex max-h-64 flex-col gap-1 overflow-auto rounded-md border border-border bg-background p-2 shadow">
                {activeAgents.map((agent) => (
                  <Label key={agent.id} className="flex items-center gap-2 whitespace-nowrap">
                    <Checkbox
                      checked={entry.agentIds?.includes(agent.id) ?? false}
                      disabled={readOnly}
                      onCheckedChange={() =>
                        update({ allowlist: draft.allowlist.map((row, at) => (at === index ? toggleEntryAgent(row, agent.id) : row)) })
                      }
                    />
                    {agent.name}
                  </Label>
                ))}
              </div>
            </details>
            <Button
              variant="ghost"
              size="sm"
              disabled={readOnly}
              onClick={() => update({ allowlist: draft.allowlist.filter((_, at) => at !== index) })}
            >
              {t("remove")}
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => update({ allowlist: [...draft.allowlist, { model: "", effort: null }] })}
          >
            {t("addModel")}
          </Button>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button disabled={readOnly || saving} onClick={() => void save()}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
    </section>
  );
}
