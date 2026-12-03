/**
 * The per-company task routing settings (`GET/PUT
 * /companies/:companyId/microvac/task-routing`): on/off, thresholds, what to
 * do on hesitation, project routing and the model allowlist.
 */
import { useEffect, useState } from "react";
import { cleanSettings, settingsPath, type AllowlistEntry, type TaskRoutingSettings } from "./settings-model.js";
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

  if (!companyId) return <p className="text-sm text-muted-foreground">Select a company to set up task routing.</p>;
  if (query.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Task routing settings could not be loaded: {String((query.error as Error).message ?? query.error)}
      </p>
    );
  }
  if (!draft || !query.data) return <p className="text-sm text-muted-foreground">Loading task routing settings…</p>;
  const readOnly = !query.data.canManage;
  const update = (patch: Partial<TaskRoutingSettings>) => setDraft({ ...draft, ...patch });
  const updateEntry = (index: number, patch: Partial<AllowlistEntry>) =>
    update({ allowlist: draft.allowlist.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });

  const save = async () => {
    setSaving(true);
    try {
      await api.put(settingsPath(companyId), cleanSettings(draft));
      await queryClient.invalidateQueries({ queryKey: ["microvac", "task-routing", companyId] });
      toast({ title: "Task routing settings saved", tone: "success" });
    } catch (error) {
      toast({ title: "Task routing settings not saved", body: String((error as Error).message ?? error), tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-4" aria-label="Task routing">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">Task routing for this company</h3>
        <p className="text-sm text-muted-foreground">
          Assigns todo tasks created without assignee to an agent from their routing cards (the agent's capabilities),
          with a project and run settings. Uses this company's decision model.
        </p>
        {readOnly ? <p className="text-sm text-muted-foreground">You need the right to manage AI connections to change these settings.</p> : null}
      </div>
      <Label className="flex items-center gap-2">
        <Checkbox checked={draft.enabled} disabled={readOnly} onCheckedChange={(value: boolean) => update({ enabled: value === true })} />
        Route unassigned tasks
      </Label>
      <Label className="flex items-center gap-2">
        <Checkbox
          checked={draft.projectRouting}
          disabled={readOnly}
          onCheckedChange={(value: boolean) => update({ projectRouting: value === true })}
        />
        Also choose a project for root tasks without one
      </Label>
      <div className="flex flex-wrap gap-4">
        <Label className="flex flex-col gap-1">
          Minimum confidence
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
          Minimum margin over the next agent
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
      <div className="flex flex-wrap items-end gap-4">
        <Label className="flex flex-col gap-1">
          When routing hesitates
          <select
            className={SELECT_CLASS}
            value={draft.hesitation}
            disabled={readOnly}
            onChange={(event) => update({ hesitation: event.target.value as TaskRoutingSettings["hesitation"] })}
          >
            <option value="decision-card">Ask on the task (top 3 agents)</option>
            <option value="fallback-agent">Assign a fallback agent</option>
          </select>
        </Label>
        {draft.hesitation === "fallback-agent" ? (
          <Label className="flex flex-col gap-1">
            Fallback agent
            <select
              className={SELECT_CLASS}
              value={draft.fallbackAgentId ?? ""}
              disabled={readOnly}
              onChange={(event) => update({ fallbackAgentId: event.target.value || null })}
            >
              <option value="">Choose an agent</option>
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
        <h4 className="text-sm font-medium">Model allowlist</h4>
        <p className="text-sm text-muted-foreground">
          Models and efforts routing may pick, and the only ones agents may set on a task. Empty: routing keeps each
          agent's model and agents are not limited.
        </p>
        {draft.allowlist.map((entry, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2" data-testid="allowlist-row">
            <Input
              aria-label="Model"
              placeholder="Model"
              value={entry.model}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { model: event.target.value })}
            />
            <Input
              aria-label="Effort"
              placeholder="Effort (optional)"
              value={entry.effort ?? ""}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { effort: event.target.value })}
            />
            <Input
              aria-label="When to use"
              placeholder="When to use"
              value={entry.whenToUse ?? ""}
              disabled={readOnly}
              onChange={(event: { target: { value: string } }) => updateEntry(index, { whenToUse: event.target.value })}
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={readOnly}
              onClick={() => update({ allowlist: draft.allowlist.filter((_, at) => at !== index) })}
            >
              Remove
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
            Add a model
          </Button>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button disabled={readOnly || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save task routing"}
        </Button>
      </div>
    </section>
  );
}
