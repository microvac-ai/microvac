import { t as T } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@/lib/router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, Search, Store, X } from "lucide-react";
import type { Agent, AgentDesiredSkillEntry } from "@paperclipai/shared";
import { agentsApi } from "../../api/agents";
import { describeError } from "../../api/errors";
import { companySkillsApi } from "../../api/companySkills";
import { instanceSettingsApi } from "../../api/instanceSettings";
import { queryKeys } from "../../lib/queryKeys";
import { resolveSkillSummaryText } from "../../lib/company-skill-summary";
import { adapterLabels } from "../../components/agent-config-primitives";
import { cn } from "../../lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { PageSkeleton } from "../../components/PageSkeleton";
import {
  applyAgentSkillSnapshot,
  isReadOnlyUnmanagedSkillEntry,
  sameSkillSelection,
  shouldScheduleSkillAutosave,
} from "../../lib/agent-skills-state";
import { AgentSkillRow, type AgentSkillRowData } from "./AgentSkillRow";
import { filterAgentSkills } from "./agent-skill-filter";
import { buildAgentSkillSourceMeta } from "./agent-skill-source";
import { AgentSkillReleasePicker, releaseShortLabel } from "./AgentSkillReleasePicker";

const MATERIALIZATION_NOTE =
  T("pages.agentSkills.AgentSkillsTab.enabledSkillsAreMaterialized", { product: "Paperclip" });

/** Company skill key of the Paperclip core skill that carries beta releases. */
const PAPERCLIP_CORE_SKILL_KEY = "paperclipai/paperclip/paperclip";

/** Build the desired-skill sync payload, carrying any active version pins. */
export function toDesiredSkillPayload(
  keys: string[],
  pins: Record<string, string>,
  versionPinsEnabled = true,
): Array<string | AgentDesiredSkillEntry> {
  return keys.map((key) => (
    versionPinsEnabled && pins[key] ? { key, versionId: pins[key]! } : key
  ));
}

/** Extract the skill key from either payload shape (string or entry). */
function desiredSkillKey(entry: string | AgentDesiredSkillEntry): string {
  return typeof entry === "string" ? entry : entry.key;
}

/** Reduce desired entries to a key → versionId map for non-default pins only. */
function pinsFromEntries(entries: AgentDesiredSkillEntry[] | undefined): Record<string, string> {
  const pins: Record<string, string> = {};
  for (const entry of entries ?? []) {
    if (entry.versionId) pins[entry.key] = entry.versionId;
  }
  return pins;
}

export function AgentSkillsTab({ agent, companyId }: { agent: Agent; companyId?: string }) {
  const queryClient = useQueryClient();
  const [skillDraft, setSkillDraft] = useState<string[]>([]);
  const [lastSavedSkills, setLastSavedSkills] = useState<string[]>([]);
  // key → pinned versionId; absence means the live default (no pin).
  const [versionPins, setVersionPins] = useState<Record<string, string>>({});
  const versionPinsRef = useRef<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [detectedOpen, setDetectedOpen] = useState(false);
  const lastSavedSkillsRef = useRef<string[]>([]);
  const hasHydratedSkillSnapshotRef = useRef(false);
  const skipNextSkillAutosaveRef = useRef(true);
  // The exact draft of a save that failed, so we don't re-fire the identical
  // payload on every `isPending` flip (that was an infinite 422 retry storm).
  const failedSkillDraftRef = useRef<string[] | null>(null);

  const { data: skillSnapshot, isLoading } = useQuery({
    queryKey: queryKeys.agents.skills(agent.id),
    queryFn: () => agentsApi.skills(agent.id, companyId),
    enabled: Boolean(companyId),
  });

  const { data: companySkills } = useQuery({
    queryKey: queryKeys.companySkills.list(companyId ?? ""),
    queryFn: () => companySkillsApi.list(companyId!),
    enabled: Boolean(companyId),
  });

  // Beta skills experimental flag — gates the per-agent release picker entirely.
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const betaSkillsEnabled = experimentalSettings?.enableBetaSkills === true;

  const paperclipCoreSkill = useMemo(
    () => (companySkills ?? []).find((skill) => skill.key === PAPERCLIP_CORE_SKILL_KEY) ?? null,
    [companySkills, skillSnapshot],
  );

  // Seeded releases (release_id IS NOT NULL) for the paperclip core skill. Only
  // fetched when the flag is on and the skill is present in the library.
  const { data: paperclipVersions } = useQuery({
    queryKey: queryKeys.companySkills.versions(companyId ?? "", paperclipCoreSkill?.id ?? ""),
    queryFn: () => companySkillsApi.versions(companyId!, paperclipCoreSkill!.id),
    enabled: Boolean(companyId && betaSkillsEnabled && paperclipCoreSkill?.id),
  });
  const paperclipReleases = useMemo(
    () => (paperclipVersions ?? []).filter((version) => version.releaseId != null),
    [paperclipVersions],
  );

  const syncSkills = useMutation({
    mutationFn: (desiredSkills: Array<string | AgentDesiredSkillEntry>) =>
      agentsApi.syncSkills(agent.id, desiredSkills, "replace", companyId),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData(queryKeys.agents.skills(agent.id), snapshot);
      lastSavedSkillsRef.current = snapshot.desiredSkills;
      setLastSavedSkills(snapshot.desiredSkills);
      const nextPins = pinsFromEntries(snapshot.desiredSkillEntries);
      versionPinsRef.current = nextPins;
      setVersionPins(nextPins);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.urlKey) }),
      ]);
    },
    onError: (_error, attemptedDesiredSkills) => {
      // Remember the (keyed) payload that failed so the autosave effect stops
      // retrying it until the user edits the draft again.
      failedSkillDraftRef.current = attemptedDesiredSkills.map(desiredSkillKey);
    },
  });

  useEffect(() => {
    setSkillDraft([]);
    setLastSavedSkills([]);
    lastSavedSkillsRef.current = [];
    setVersionPins({});
    versionPinsRef.current = {};
    hasHydratedSkillSnapshotRef.current = false;
    skipNextSkillAutosaveRef.current = true;
    failedSkillDraftRef.current = null;
  }, [agent.id]);

  // Hydrate version pins from the persisted snapshot. Skipped while a save is in
  // flight so an optimistic pin selection isn't reverted by stale query data.
  useEffect(() => {
    if (!skillSnapshot || syncSkills.isPending) return;
    const nextPins = pinsFromEntries(skillSnapshot.desiredSkillEntries);
    versionPinsRef.current = nextPins;
    setVersionPins(nextPins);
  }, [skillSnapshot, syncSkills.isPending]);

  useEffect(() => {
    if (!skillSnapshot) return;
    const nextState = applyAgentSkillSnapshot(
      {
        draft: skillDraft,
        lastSaved: lastSavedSkillsRef.current,
        hasHydratedSnapshot: hasHydratedSkillSnapshotRef.current,
      },
      skillSnapshot.desiredSkills,
    );
    skipNextSkillAutosaveRef.current = nextState.shouldSkipAutosave;
    hasHydratedSkillSnapshotRef.current = nextState.hasHydratedSnapshot;
    setSkillDraft(nextState.draft);
    lastSavedSkillsRef.current = nextState.lastSaved;
    setLastSavedSkills(nextState.lastSaved);
  }, [skillDraft, skillSnapshot]);

  useEffect(() => {
    if (!skillSnapshot) return;
    if (skipNextSkillAutosaveRef.current) {
      skipNextSkillAutosaveRef.current = false;
      return;
    }
    if (syncSkills.isPending) return;
    if (
      !shouldScheduleSkillAutosave({
        draft: skillDraft,
        lastSaved: lastSavedSkillsRef.current,
        failedDraft: failedSkillDraftRef.current,
      })
    ) {
      return;
    }

    const timeout = window.setTimeout(() => {
      if (
        shouldScheduleSkillAutosave({
          draft: skillDraft,
          lastSaved: lastSavedSkillsRef.current,
          failedDraft: failedSkillDraftRef.current,
        })
      ) {
        syncSkills.mutate(toDesiredSkillPayload(
          skillDraft,
          versionPinsRef.current,
          betaSkillsEnabled,
        ));
      }
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [
    betaSkillsEnabled,
    skillDraft,
    skillSnapshot,
    syncSkills.isPending,
    syncSkills.isError,
    syncSkills.mutate,
  ]);

  const companySkillByKey = useMemo(
    () => new Map((companySkills ?? []).map((skill) => [skill.key, skill])),
    [companySkills],
  );
  const companySkillKeys = useMemo(
    () => new Set((companySkills ?? []).map((skill) => skill.key)),
    [companySkills],
  );
  const adapterEntryByKey = useMemo(
    () => new Map((skillSnapshot?.entries ?? []).map((entry) => [entry.key, entry])),
    [skillSnapshot],
  );

  const unsupported = skillSnapshot?.mode === "unsupported";

  // Library skills → row models (the store's visual language, tuned for rows).
  const libraryRows = useMemo<AgentSkillRowData[]>(
    () =>
      (companySkills ?? []).filter((skill) => !(skillSnapshot?.entries ?? []).some((entry) => entry.key === skill.key && entry.readOnly)).map((skill) => ({
        key: skill.key,
        name: skill.name,
        icon: {
          key: skill.key,
          name: skill.name,
          slug: skill.slug,
          iconUrl: skill.iconUrl,
          color: skill.color,
        },
        summary: resolveSkillSummaryText(skill, { fallbackKey: true }),
        chip: skill.categories[0] ?? null,
        sourceMeta: buildAgentSkillSourceMeta(skill),
        linkTo: `/skills/${skill.id}`,
        // search haystack (mirrors the store's discoveryMatchesSearch fields)
        slug: skill.slug,
        author: skill.authorName ?? skill.sourceLabel,
        tagline: skill.tagline,
        description: skill.description,
        categories: skill.categories,
      })),
    [companySkills, skillSnapshot],
  );

  // Adapter-detected, user-installed / unmanaged skills → read-only rows.
  const detectedRows = useMemo<AgentSkillRowData[]>(
    () =>
      (skillSnapshot?.entries ?? [])
        .filter((entry) => (entry.readOnly && entry.desired) || isReadOnlyUnmanagedSkillEntry(entry, companySkillKeys))
        .map((entry) => ({
          key: entry.key,
          name: entry.runtimeName ?? entry.key,
          icon: { key: entry.key, name: entry.runtimeName ?? entry.key, slug: null, iconUrl: null, color: null },
          summary: entry.detail ?? null,
          chip: null,
          linkTo: null,
          originLabel: entry.originLabel ?? null,
          locationLabel: entry.locationLabel ?? null,
        })),
    [companySkillKeys, skillSnapshot],
  );

  const enabledRows = useMemo(
    () => libraryRows.filter((row) => skillDraft.includes(row.key)),
    [libraryRows, skillDraft],
  );
  const availableRows = useMemo(
    () => libraryRows.filter((row) => !skillDraft.includes(row.key)),
    [libraryRows, skillDraft],
  );

  // Desired keys that no longer exist in the library → actionable warnings.
  const staleDesiredKeys = useMemo(
    () => skillDraft.filter((key) => !companySkillByKey.has(key)),
    [companySkillByKey, skillDraft],
  );

  const filteredEnabled = useMemo(() => filterAgentSkills(enabledRows, search), [enabledRows, search]);
  const filteredAvailable = useMemo(() => filterAgentSkills(availableRows, search), [availableRows, search]);
  const filteredDetected = useMemo(() => filterAgentSkills(detectedRows, search), [detectedRows, search]);

  const applicationLabel = useMemo(() => {
    switch (skillSnapshot?.mode) {
      case "persistent":
        return T("pages.agentSkills.AgentSkillsTab.keptInWorkspace");
      case "ephemeral":
        return T("pages.agentSkills.AgentSkillsTab.appliedOnNextRun");
      case "unsupported":
        return T("pages.agentSkills.AgentSkillsTab.trackedOnly");
      default:
        return null;
    }
  }, [skillSnapshot?.mode]);

  const unsupportedMessage = useMemo(() => {
    if (!unsupported) return null;
    if (
      agent.adapterType === "acpx_local" &&
      typeof agent.adapterConfig.agent === "string" &&
      agent.adapterConfig.agent === "custom"
    ) {
      return T("pages.agentSkills.AgentSkillsTab.productCannotManageSkills", { product: "Paperclip" });
    }
    if (agent.adapterType === "openclaw_gateway") {
      return T("pages.agentSkills.AgentSkillsTab.productCannotManageOpenclaw", { product: "Paperclip" });
    }
    return T("pages.agentSkills.AgentSkillsTab.productCannotManageSkills2", { product: "Paperclip" });
  }, [agent.adapterConfig.agent, agent.adapterType, unsupported]);

  const hasUnsavedChanges = !sameSkillSelection(skillDraft, lastSavedSkills);

  const toggleSkill = (key: string, next: boolean) => {
    setSkillDraft((current) =>
      next
        ? Array.from(new Set([...current, key]))
        : current.filter((value) => value !== key),
    );
  };

  // Explicit release selection saves immediately (no autosave debounce), carrying
  // the current draft so an in-flight toggle isn't dropped.
  const handleReleaseChange = (key: string, versionId: string | null) => {
    const nextPins = { ...versionPinsRef.current };
    if (versionId) nextPins[key] = versionId;
    else delete nextPins[key];
    versionPinsRef.current = nextPins;
    setVersionPins(nextPins);
    syncSkills.mutate(toDesiredSkillPayload(skillDraft, nextPins));
  };

  // The release picker only applies to the enabled paperclip core skill while the
  // beta-skills flag is on and seeded releases exist.
  const releasePickerActive = betaSkillsEnabled && paperclipReleases.length > 0;

  const renderRow = (row: AgentSkillRowData, variant: "enabled" | "available") => {
    // Historical assignments stay interactive so the user can remove them.
    // The server rejects new assignments and omits stale ones from native
    // runtime context, so disabling an enabled row would only trap stale data.
    const legacyPaperclipBlocked = agent.adapterType === "paperclip_runner"
      && variant === "available"
      && row.key === PAPERCLIP_CORE_SKILL_KEY;
    const rowDisabled = unsupported || legacyPaperclipBlocked;
    const rowDisabledReason = legacyPaperclipBlocked
      ? T("pages.agentSkills.AgentSkillsTab.productRunnerUsesNative", { product: "Paperclip" })
      : unsupportedMessage;
    const showReleasePicker =
      releasePickerActive && variant === "enabled" && row.key === PAPERCLIP_CORE_SKILL_KEY;
    const pinnedVersionId = versionPins[row.key] ?? null;
    const pinnedRelease = pinnedVersionId
      ? paperclipReleases.find((release) => release.id === pinnedVersionId) ?? null
      : null;

    return (
      <AgentSkillRow
        key={row.key}
        variant={variant}
        data={row}
        checked={variant === "enabled"}
        disabled={rowDisabled}
        disabledReason={rowDisabledReason}
        onCheckedChange={(next) => toggleSkill(row.key, next)}
        badge={
          showReleasePicker && pinnedRelease ? (
            <Badge variant="secondary" className="text-(length:--text-nano)">
              {T("pages.agentSkills.AgentSkillsTab.beta")} {releaseShortLabel(pinnedRelease)}
            </Badge>
          ) : undefined
        }
        accessory={
          showReleasePicker ? (
            <AgentSkillReleasePicker
              releases={paperclipReleases}
              value={pinnedVersionId}
              disabled={rowDisabled || syncSkills.isPending}
              onChange={(versionId) => handleReleaseChange(row.key, versionId)}
            />
          ) : undefined
        }
      />
    );
  };

  const libraryEmpty = libraryRows.length === 0;

  return (
    <div className="max-w-4xl space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">
            {T("pages.agentSkills.AgentSkillsTab.enabledOfTotalEnabled", { enabled: enabledRows.length, total: libraryRows.length })}
          </span>
          {applicationLabel ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex cursor-default items-center rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
                  {applicationLabel}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-xs">
                {unsupported ? unsupportedMessage : MATERIALIZATION_NOTE}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <SaveStatusChip
            pending={syncSkills.isPending}
            unsaved={hasUnsavedChanges}
            error={syncSkills.isError && hasUnsavedChanges} // query-error-ok: syncSkills is a save mutation result, not a query read
          />
          <div data-canonical-toolbar="agent-skills" role="toolbar" aria-label={T("pages.agentSkills.AgentSkillsTab.agentSkillsControls")} className="ml-auto flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={T("pages.agentSkills.AgentSkillsTab.searchSkills")}
                className="h-8 w-full pl-8 sm:w-56"
                aria-label={T("pages.agentSkills.AgentSkillsTab.searchSkills")}
              />
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0">
              <Link to="/skills" className="no-underline">
                <Store className="h-3.5 w-3.5" />
                {T("pages.agentSkills.AgentSkillsTab.browseSkillsStore")}
              </Link>
            </Button>
          </div>
        </div>

        {syncSkills.isError ? ( // query-error-ok: syncSkills is a save mutation result; copy rendered from the mutation error below
          <p className="text-xs text-destructive">
            {describeError(syncSkills.error).body}
          </p>
        ) : null}
      </div>

      {/* Unsupported adapter banner */}
      {unsupportedMessage ? (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          {unsupportedMessage}
        </div>
      ) : null}

      {/* Stale desired-skill warnings — one compact, removable row per key */}
      {staleDesiredKeys.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-amber-300/60 dark:border-amber-500/30">
          {staleDesiredKeys.map((key) => (
            <div
              key={key}
              className="flex items-center justify-between gap-3 border-b border-amber-300/40 bg-amber-50/60 px-3 py-2 text-xs text-amber-800 last:border-b-0 dark:border-amber-500/20 dark:bg-amber-950/20 dark:text-amber-200"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium">{key}</span> {T("pages.agentSkills.AgentSkillsTab.isEnabledButMissing")}
              </span>
              <button
                type="button"
                onClick={() => toggleSkill(key, false)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-400/50 px-2 py-0.5 font-medium transition-colors hover:bg-amber-100/60 dark:hover:bg-amber-900/30"
              >
                <X className="h-3 w-3" />
                {T("pages.agentSkills.AgentSkillsTab.remove")}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {isLoading ? (
        <PageSkeleton variant="list" />
      ) : libraryEmpty && detectedRows.length === 0 ? (
        <EmptyLibraryCard />
      ) : (
        <div className="space-y-4">
          <SkillSection title={T("pages.agentSkills.AgentSkillsTab.enabledOnThisAgent")} count={filteredEnabled.length}>
            {filteredEnabled.length > 0 ? (
              filteredEnabled.map((row) => renderRow(row, "enabled"))
            ) : (
              <SectionEmpty>
                {search ? T("pages.agentSkills.AgentSkillsTab.noEnabledSkillsMatch") : T("pages.agentSkills.AgentSkillsTab.noSkillsEnabledOn")}
              </SectionEmpty>
            )}
          </SkillSection>

          <SkillSection title={T("pages.agentSkills.AgentSkillsTab.availableFromTheLibrary")} count={filteredAvailable.length}>
            {filteredAvailable.length > 0 ? (
              filteredAvailable.map((row) => renderRow(row, "available"))
            ) : (
              <SectionEmpty>
                {search
                  ? T("pages.agentSkills.AgentSkillsTab.noAvailableSkillsMatch")
                  : libraryEmpty
                    ? T("pages.agentSkills.AgentSkillsTab.importSkillsIntoThe")
                    : T("pages.agentSkills.AgentSkillsTab.everyLibrarySkillIs")}
              </SectionEmpty>
            )}
          </SkillSection>

          {detectedRows.length > 0 ? (
            <Collapsible open={detectedOpen} onOpenChange={setDetectedOpen}>
              <div className="overflow-hidden rounded-lg border border-border">
                <CollapsibleTrigger className="flex w-full items-center gap-2 bg-muted/50 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 text-muted-foreground transition-transform",
                      detectedOpen ? "" : "-rotate-90",
                    )}
                  />
                  <span className="text-xs font-medium text-muted-foreground">
                    {T("pages.agentSkills.AgentSkillsTab.automaticAndDetectedSkills")}
                  </span>
                  <span className="text-xs text-muted-foreground/70">{filteredDetected.length}</span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {filteredDetected.length > 0 ? (
                    filteredDetected.map((row) => (
                      <AgentSkillRow key={row.key} variant="readonly" data={row} />
                    ))
                  ) : (
                    <SectionEmpty>{T("pages.agentSkills.AgentSkillsTab.noDetectedSkillsMatch")}</SectionEmpty>
                  )}
                </CollapsibleContent>
              </div>
            </Collapsible>
          ) : null}

          <div className="text-xs text-muted-foreground">
            {T("pages.agentSkills.AgentSkillsTab.adapter")} {adapterLabels[agent.adapterType] ?? agent.adapterType}
          </div>
        </div>
      )}
    </div>
  );
}

function SaveStatusChip({
  pending,
  unsaved,
  error,
}: {
  pending: boolean;
  unsaved: boolean;
  error: boolean;
}) {
  if (pending) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {T("pages.agentSkills.AgentSkillsTab.saving")}
      </span>
    );
  }
  if (error) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-destructive">
        <AlertCircle className="h-3.5 w-3.5" />
        {T("pages.agentSkills.AgentSkillsTab.couldnTSave")}
      </span>
    );
  }
  if (unsaved) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {T("pages.agentSkills.AgentSkillsTab.savingSoon")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-(--status-task-done)">
      <CheckCircle2 className="h-3.5 w-3.5" />
      {T("pages.agentSkills.AgentSkillsTab.saved")}
    </span>
  );
}

function SkillSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-2 bg-muted/50 px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span className="text-xs text-muted-foreground/70">{count}</span>
      </div>
      <div>{children}</div>
    </section>
  );
}

function SectionEmpty({ children }: { children: React.ReactNode }) {
  return <div className="px-3 py-4 text-xs text-muted-foreground">{children}</div>;
}

function EmptyLibraryCard() {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center">
      <Store className="h-8 w-8 text-muted-foreground/60" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{T("pages.agentSkills.AgentSkillsTab.noSkillsInThe")}</p>
        <p className="text-xs text-muted-foreground">
          {T("pages.agentSkills.AgentSkillsTab.installSkillsToThe")}
        </p>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link to="/skills" className="no-underline">
          <Store className="h-3.5 w-3.5" />
          {T("pages.agentSkills.AgentSkillsTab.browseSkillsStore")}
        </Link>
      </Button>
    </div>
  );
}
