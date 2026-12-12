import { t as T } from "@/i18n";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { HelpCircle, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";
import { AGENT_ROLE_LABELS } from "@paperclipai/shared";

/* ---- Help text for (?) tooltips ---- */
export const help: Record<string, string> = {
  name: "Display name for this agent.",
  get title() { return T("components.agentConfigPrimitives.jobTitleShownIn"); },
  role: "Organizational role. Determines position and capabilities.",
  get reportsTo() { return T("components.agentConfigPrimitives.theAgentThisOne"); },
  get capabilities() { return T("components.agentConfigPrimitives.describesWhatThisAgent"); },
  get adapterType() { return T("components.agentConfigPrimitives.howThisAgentRuns"); },
  get cwd() { return T("components.agentConfigPrimitives.deprecatedLegacyWorkingDirectory"); },
  promptTemplate: "Sent on every heartbeat. Keep this small and dynamic. Use it for current-task framing, not large static instructions. Supports {{ agent.id }}, {{ agent.name }}, {{ agent.role }} and other template variables.",
  get model() { return T("components.agentConfigPrimitives.overrideTheDefaultModel"); },
  get thinkingEffort() { return T("components.agentConfigPrimitives.controlModelReasoningDepth"); },
  get chrome() { return T("components.agentConfigPrimitives.enableClaudeSChrome"); },
  get dangerouslySkipPermissions() { return T("components.agentConfigPrimitives.runUnattendedByAuto"); },
  get dangerouslyBypassSandbox() { return T("components.agentConfigPrimitives.runCodexWithoutSandbox"); },
  get search() { return T("components.agentConfigPrimitives.enableCodexWebSearch"); },
  get fastMode() { return T("components.agentConfigPrimitives.enableCodexFastMode"); },
  get workspaceStrategy() { return T("components.agentConfigPrimitives.howProductShouldRealize", { product: "Paperclip" }); },
  get workspaceBaseRef() { return T("components.agentConfigPrimitives.baseGitRefUsed"); },
  workspaceBranchTemplate: "Template for naming derived branches. Supports {{issue.identifier}}, {{issue.title}}, {{agent.name}}, {{project.id}}, {{workspace.repoRef}}, and {{slug}}.",
  get worktreeParentDir() { return T("components.agentConfigPrimitives.directoryWhereDerivedWorktrees"); },
  get runtimeServicesJson() { return T("components.agentConfigPrimitives.optionalWorkspaceRuntimeService"); },
  get maxTurnsPerRun() { return T("components.agentConfigPrimitives.maximumNumberOfAgentic"); },
  get command() { return T("components.agentConfigPrimitives.theCommandToExecute"); },
  get localCommand() { return T("components.agentConfigPrimitives.overrideThePathTo"); },
  get args() { return T("components.agentConfigPrimitives.commandLineArgumentsComma"); },
  get extraArgs() { return T("components.agentConfigPrimitives.extraCliArgumentsFor"); },
  get envVars() { return T("components.agentConfigPrimitives.environmentVariablesInjectedInto"); },
  get secretAccess() { return T("components.agentConfigPrimitives.secretsThisAgentCan"); },
  get bootstrapPrompt() { return T("components.agentConfigPrimitives.onlySentWhenProduct", { product: "Paperclip" }); },
  get payloadTemplateJson() { return T("components.agentConfigPrimitives.optionalJsonMergedInto", { product: "Paperclip" }); },
  get webhookUrl() { return T("components.agentConfigPrimitives.theUrlThatReceives"); },
  get heartbeatInterval() { return T("components.agentConfigPrimitives.runThisAgentAutomatically"); },
  get intervalSec() { return T("components.agentConfigPrimitives.secondsBetweenAutomaticHeartbeat"); },
  get timeoutSec() { return T("components.agentConfigPrimitives.maximumSecondsARun"); },
  get graceSec() { return T("components.agentConfigPrimitives.secondsToWaitAfter"); },
  get wakeOnDemand() { return T("components.agentConfigPrimitives.allowThisAgentTo"); },
  get cooldownSec() { return T("components.agentConfigPrimitives.minimumSecondsBetweenConsecutive"); },
  get maxConcurrentRuns() { return T("components.agentConfigPrimitives.maximumNumberOfHeartbeat"); },
  get maxSecondaryRuns() { return T("components.agentConfigPrimitives.additionalRunsThisAgent"); },
  get maxTurnContinuationEnabled() { return T("components.agentConfigPrimitives.automaticallyQueueBoundedContinuation"); },
  get maxTurnContinuationMaxAttempts() { return T("components.agentConfigPrimitives.maximumAutomaticContinuationsAfter"); },
  get maxTurnContinuationDelaySec() { return T("components.agentConfigPrimitives.secondsToWaitBefore"); },
  get budgetMonthlyCents() { return T("components.agentConfigPrimitives.monthlySpendingLimitIn"); },
};

import { getAdapterLabels } from "../adapters/adapter-display-registry";

export const adapterLabels = getAdapterLabels();

export const roleLabels = AGENT_ROLE_LABELS as Record<string, string>;

/* ---- Primitive components ---- */

export function HintIcon({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex text-muted-foreground/50 hover:text-muted-foreground transition-colors">
          <HelpCircle className="h-3 w-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode; configSection?: import("../adapters/types").AdapterConfigSection }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-1">
        <label className="text-xs text-muted-foreground">{label}</label>
        {hint && <HintIcon text={hint} />}
      </div>
      {children}
    </div>
  );
}

export function ToggleField({
  label,
  hint,
  checked,
  onChange,
  toggleTestId,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  toggleTestId?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        {hint && <HintIcon text={hint} />}
      </div>
      {/* Gallery feedback r3: was a hand-rolled h-5 w-9 pill with a bg-green-600
          track — the app's second switch implementation. Converged on the one
          canonical ToggleSwitch (status-green on-state), DESIGN.md principle 1. */}
      <ToggleSwitch
        data-testid={toggleTestId}
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function ToggleWithNumber({
  label,
  hint,
  checked,
  onCheckedChange,
  number,
  onNumberChange,
  numberLabel,
  numberHint,
  numberPrefix,
  showNumber,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  number: number;
  onNumberChange: (v: number) => void;
  numberLabel: string;
  numberHint?: string;
  numberPrefix?: string;
  showNumber: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{label}</span>
          {hint && <HintIcon text={hint} />}
        </div>
        <ToggleSwitch
          checked={checked}
          onCheckedChange={onCheckedChange}
        />
      </div>
      {showNumber && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {numberPrefix && <span>{numberPrefix}</span>}
          <input
            type="number"
            className="w-16 rounded-md border border-border px-2 py-0.5 bg-transparent outline-none text-xs font-mono text-center"
            value={number}
            onChange={(e) => onNumberChange(Number(e.target.value))}
          />
          <span>{numberLabel}</span>
          {numberHint && <HintIcon text={numberHint} />}
        </div>
      )}
    </div>
  );
}

export function CollapsibleSection({
  title,
  icon,
  open,
  onToggle,
  bordered,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  bordered?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(bordered && "border-t border-border")}>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-2 w-full px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-accent/30 transition-colors"
        onClick={onToggle}
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {icon}
        {title}
      </button>
      {open && <div className="px-4 pb-3">{children}</div>}
    </div>
  );
}

export function AutoExpandTextarea({
  value,
  onChange,
  onBlur,
  placeholder,
  minRows,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  minRows?: number;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const rows = minRows ?? 3;
  const lineHeight = 20;
  const minHeight = rows * lineHeight;

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [minHeight]);

  useEffect(() => { adjustHeight(); }, [value, adjustHeight]);

  return (
    <textarea
      ref={textareaRef}
      className="w-full rounded-md border border-border px-2.5 py-1.5 bg-transparent outline-none text-sm font-mono placeholder:text-muted-foreground/40 resize-none overflow-hidden"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      style={{ minHeight }}
    />
  );
}

/**
 * Text input that manages internal draft state.
 * Calls `onCommit` on blur (and optionally on every change if `immediate` is set).
 */
export function DraftInput({
  value,
  onCommit,
  immediate,
  className,
  ...props
}: {
  value: string;
  onCommit: (v: string) => void;
  immediate?: boolean;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "className">) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  return (
    <input
      className={className}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (immediate) onCommit(e.target.value);
      }}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      {...props}
    />
  );
}

/**
 * Auto-expanding textarea with draft state and blur-commit.
 */
export function DraftTextarea({
  value,
  onCommit,
  immediate,
  placeholder,
  minRows,
}: {
  value: string;
  onCommit: (v: string) => void;
  immediate?: boolean;
  placeholder?: string;
  minRows?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const rows = minRows ?? 3;
  const lineHeight = 20;
  const minHeight = rows * lineHeight;

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [minHeight]);

  useEffect(() => { adjustHeight(); }, [draft, adjustHeight]);

  return (
    <textarea
      ref={textareaRef}
      className="w-full rounded-md border border-border px-2.5 py-1.5 bg-transparent outline-none text-sm font-mono placeholder:text-muted-foreground/40 resize-none overflow-hidden"
      placeholder={placeholder}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (immediate) onCommit(e.target.value);
      }}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      style={{ minHeight }}
    />
  );
}

/**
 * Number input with draft state and blur-commit.
 */
export function DraftNumberInput({
  value,
  onCommit,
  immediate,
  className,
  ...props
}: {
  value: number;
  onCommit: (v: number) => void;
  immediate?: boolean;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "className" | "type">) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <input
      type="number"
      className={className}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (immediate) onCommit(Number(e.target.value) || 0);
      }}
      onBlur={() => {
        const num = Number(draft) || 0;
        if (num !== value) onCommit(num);
      }}
      {...props}
    />
  );
}

/**
 * "Choose" button that opens a dialog explaining the user must manually
 * type the path due to browser security limitations.
 */
export function ChoosePathButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent/50 transition-colors shrink-0"
        onClick={() => setOpen(true)}
      >
        {T("components.agentConfigPrimitives.choose")}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{T("components.agentConfigPrimitives.specifyPathManually")}</DialogTitle>
            <DialogDescription>
              {T("components.agentConfigPrimitives.browserSecurityBlocksApps")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <section className="space-y-1.5">
              <p className="font-medium">{T("components.agentConfigPrimitives.macosFinder")}</p>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>{T("components.agentConfigPrimitives.findTheFolderIn")}</li>
                <li>{T("components.agentConfigPrimitives.hold")} <kbd>{T("components.agentConfigPrimitives.option")}</kbd> {T("components.agentConfigPrimitives.andRightClickThe")}</li>
                <li>{T("components.agentConfigPrimitives.clickCopyFolderName")}</li>
                <li>{T("components.agentConfigPrimitives.pasteTheResultInto")}</li>
              </ol>
              <p className="rounded-md bg-muted px-2 py-1 font-mono text-xs">
                /Users/yourname/Documents/project
              </p>
            </section>
            <section className="space-y-1.5">
              <p className="font-medium">{T("components.agentConfigPrimitives.windowsFileExplorer")}</p>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>{T("components.agentConfigPrimitives.findTheFolderIn2")}</li>
                <li>{T("components.agentConfigPrimitives.hold")} <kbd>{T("components.agentConfigPrimitives.shift")}</kbd> {T("components.agentConfigPrimitives.andRightClickThe")}</li>
                <li>{T("components.agentConfigPrimitives.clickCopyAsPath")}</li>
                <li>{T("components.agentConfigPrimitives.pasteTheResultInto")}</li>
              </ol>
              <p className="rounded-md bg-muted px-2 py-1 font-mono text-xs">
                {T("components.agentConfigPrimitives.cUsersYournameDocuments")}
              </p>
            </section>
            <section className="space-y-1.5">
              <p className="font-medium">{T("components.agentConfigPrimitives.terminalFallbackMacosLinux")}</p>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>{T("components.agentConfigPrimitives.run")} <code>cd /path/to/folder</code>.</li>
                <li>{T("components.agentConfigPrimitives.run")} <code>pwd</code>.</li>
                <li>{T("components.agentConfigPrimitives.copyTheOutputAnd")}</li>
              </ol>
            </section>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Label + input rendered on the same line (inline layout for compact fields).
 */
export function InlineField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-1.5 shrink-0">
        <label className="text-xs text-muted-foreground">{label}</label>
        {hint && <HintIcon text={hint} />}
      </div>
      <div className="w-24 ml-auto">{children}</div>
    </div>
  );
}
