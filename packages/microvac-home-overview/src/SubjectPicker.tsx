/**
 * The subject of a task, on the task page (ADR 0048): shows who chose it, and
 * lets a person correct it. The choice applies to the root of the task.
 */
import { api, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, i18n, useMutation, useQuery, useQueryClient } from "@microvac/ui";
import { messages, NAMESPACE } from "./messages.js";

i18n.register(NAMESPACE, messages);

interface Subject {
  id: string;
  title: string;
  state: "active" | "set_aside" | "closed";
}
interface TaskSubject {
  taskId: string;
  subject: Subject | null;
  by: "agent" | "person" | null;
}
export interface TaskSlotProps {
  context?: { companyId?: string | null; entityId?: string | null; entityType?: string | null };
}

/** The plugin is off for this company, or the task is not readable: nothing to show. */
export const isNotFound = (error: unknown) => typeof error === "object" && error !== null && "status" in error && error.status === 404;

export function SubjectPicker({ context }: TaskSlotProps) {
  if (context?.entityType !== "issue" || !context.entityId || !context.companyId) return null;
  return <Picker companyId={context.companyId} taskId={context.entityId} />;
}

function Picker({ companyId, taskId }: { companyId: string; taskId: string }) {
  const { t } = i18n.useTranslation(NAMESPACE);
  const client = useQueryClient();
  const base = `/companies/${encodeURIComponent(companyId)}/home-overview`;
  const path = `${base}/tasks/${encodeURIComponent(taskId)}/subject`;
  const key = ["microvac", "subjects", companyId];
  const current = useQuery<TaskSubject>({ queryKey: [...key, "task", taskId], queryFn: () => api.get(path), retry: false });
  const all = useQuery<{ subjects: Subject[] }>({ queryKey: [...key, "list"], queryFn: () => api.get(`${base}/subjects`), retry: false });
  const choose = useMutation<TaskSubject, string | null>({
    mutationFn: (subjectId) => api.put(path, { subjectId }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  if (isNotFound(current.error)) return null;
  if (current.error || all.error) return <p role="alert" className="text-xs text-destructive">{t("subject.loadError")}</p>;
  if (!current.data || !all.data) return null;

  const { subject, by } = current.data;
  const nameOf = ({ title, state }: Subject) => (state === "set_aside" ? t("subject.setAside", { title }) : title);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t("subject.label")}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={choose.isPending}>
            {subject ? nameOf(subject) : t(by ? "subject.none" : "subject.unset")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {all.data.subjects
            .filter(({ state }) => state !== "closed")
            .map((choice) => (
              <DropdownMenuItem key={choice.id} onSelect={() => choose.mutate(choice.id)}>
                {nameOf(choice)}
              </DropdownMenuItem>
            ))}
          <DropdownMenuItem onSelect={() => choose.mutate(null)}>{t("subject.none")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {by === "agent" ? <span className="text-xs text-muted-foreground">{t("subject.byAgent")}</span> : null}
      {choose.error ? <span role="alert" className="text-xs text-destructive">{t("subject.saveError")}</span> : null}
    </div>
  );
}
