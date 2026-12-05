import { describeError } from "@/api/errors";
import { ShieldCheck, ShieldX, ArrowRight } from "lucide-react";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";
import { t as T } from "@/i18n";

export interface ProjectAccessNoticeProps {
  agentName?: string;
  projectName?: string;
  ready: boolean;
  canManage: boolean;
  canRetry: boolean;
  onManage: () => void;
  onRetry: () => void;
  error?: Error | null;
  className?: string;
}

export function ProjectAccessNotice({ agentName = "This agent", projectName, ready, canManage, canRetry, onManage, onRetry, error, className }: ProjectAccessNoticeProps) {
  return <section role={ready ? "status" : "alert"} aria-label={T("components.ProjectAccessNotice.projectAccess")} className={cn("space-y-4 rounded-lg border border-border p-4", className)}>
    <div className="flex items-start gap-3">
      {ready ? <ShieldCheck className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden /> : <ShieldX className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />}
      <div className="min-w-0 space-y-2">
        <h3 className="text-sm font-semibold">{ready ? T("components.ProjectAccessNotice.projectAccessIsReady") : T("components.ProjectAccessNotice.agentnameCanTAccess", { agentName })}</h3>
        <p className="text-sm text-muted-foreground">{ready
          ? T("components.ProjectAccessNotice.theAgentCanNow")
          : T("components.ProjectAccessNotice.thisTaskNeedsValue", { value: projectName ?? "a project" })}</p>
        {!ready && !canManage && <p className="text-sm text-muted-foreground">{T("components.ProjectAccessNotice.aPersonWithAgent")}</p>}
      </div>
    </div>
    <div className="flex flex-wrap gap-2 pl-8">
      {ready ? canRetry && <Button size="sm" onClick={onRetry}>{T("components.ProjectAccessNotice.retryTask")}<ArrowRight className="size-4" aria-hidden /></Button>
        : <Button size="sm" variant="outline" onClick={onManage}>{canManage ? T("components.ProjectAccessNotice.manageProjectAccess") : T("components.ProjectAccessNotice.viewAgentAccess")}<ArrowRight className="size-4" aria-hidden /></Button>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{describeError(error).body}</p>}
    {!ready && <details className="pl-8 text-xs text-muted-foreground"><summary className="cursor-pointer">{T("components.ProjectAccessNotice.runDetails")}</summary>
      <dl className="mt-3 grid grid-cols-2 gap-2"><dt>{T("components.ProjectAccessNotice.stoppedDuring")}</dt><dd>{T("components.ProjectAccessNotice.workspaceSetup")}</dd><dt>{T("components.ProjectAccessNotice.reason")}</dt><dd>{T("components.ProjectAccessNotice.projectOutsideAllowedScope")}</dd><dt>{T("components.ProjectAccessNotice.providerStarted")}</dt><dd>{T("components.ProjectAccessNotice.no")}</dd></dl>
    </details>}
  </section>;
}
