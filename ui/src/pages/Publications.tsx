import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import {
  PUBLICATION_PHASES_BY_TYPE,
  PUBLICATION_PIPELINE_STATUSES,
  PUBLICATION_TYPES,
  PUBLICATION_VALIDATION_PHASES,
  isPublicationValidationPhase,
  type PublicationStatus,
  type PublicationType,
  type PublicationValidationPhase,
} from "@paperclipai/shared";
import { t as T } from "@/i18n";
import { useCompany } from "@/context/CompanyContext";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";
import { classifyError, describeError } from "@/api/errors";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { SelectPopover, type SelectPopoverOption } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable-panels";
import {
  isVideoMediaUrl,
  publicationMediaUrl,
  publicationText,
  publicationsApi,
  type Publication,
} from "@/api/publications";
import { PublicationsCalendar, PublicationsTimeline } from "./PublicationsSchedule";

const ALL = "all";

export function statusLabel(status: PublicationStatus): string {
  switch (status) {
    case "draft": return T("pages.Publications.statusDraft");
    case "media_review": return T("pages.Publications.statusMediaReview");
    case "editorial_review": return T("pages.Publications.statusEditorialReview");
    case "send_authorization": return T("pages.Publications.statusSendAuthorization");
    case "scheduled": return T("pages.Publications.statusScheduled");
    case "published": return T("pages.Publications.statusPublished");
    case "to_verify": return T("pages.Publications.statusToVerify");
    case "failed": return T("pages.Publications.statusFailed");
    default: return status;
  }
}

function phaseLabel(phase: PublicationValidationPhase): string {
  return phase === "media_review" ? T("pages.Publications.statusMediaReview") : T("pages.Publications.statusEditorialReview");
}

const TERMINAL_OUTCOMES: readonly PublicationStatus[] = ["published", "to_verify", "failed"];

export function statusBadgeVariant(status: PublicationStatus): "outline" | "secondary" | "default" | "destructive" {
  if (status === "failed") return "destructive";
  if (status === "published") return "default";
  if (status === "draft") return "outline";
  return "secondary";
}

/** Plan decision 26: an inline preview, not a bare link. */
function PublicationMediaPreview({ content }: { content: Record<string, unknown> }) {
  const url = publicationMediaUrl(content);
  if (!url) return null;
  return isVideoMediaUrl(url) ? (
    <video src={url} controls className="max-h-64 w-full rounded-md border border-border bg-black" />
  ) : (
    <img src={url} alt="" className="max-h-64 w-full rounded-md border border-border object-contain" />
  );
}

function PublicationListRow({
  publication,
  selected,
  checked,
  onSelect,
  onToggleCheck,
}: {
  publication: Publication;
  selected: boolean;
  checked: boolean;
  onSelect: () => void;
  onToggleCheck: (value: boolean) => void;
}) {
  const mediaUrl = publicationMediaUrl(publication.content);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect(); }}
      className={`flex items-start gap-3 border-b border-border px-3 py-2.5 text-left ${selected ? "bg-accent" : "hover:bg-accent/50"}`}
      data-testid="publication-row"
      data-selected={selected}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onToggleCheck(value === true)}
        onClick={(event) => event.stopPropagation()}
        aria-label={T("pages.Publications.selectThisPublication")}
        className="mt-1"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{publication.type}</Badge>
          <Badge variant={statusBadgeVariant(publication.status)}>{statusLabel(publication.status)}</Badge>
          {mediaUrl ? <FileText aria-hidden="true" className="size-3.5 text-muted-foreground" /> : null}
        </div>
        <p className="truncate text-sm text-foreground">
          {publicationText(publication.content) || T("pages.Publications.noTextContent")}
        </p>
      </div>
    </div>
  );
}

function ReworkForm({
  type,
  defaultPhases,
  busy,
  onSubmit,
  onCancel,
}: {
  type: PublicationType;
  defaultPhases: readonly PublicationValidationPhase[];
  busy: boolean;
  onSubmit: (phases: PublicationValidationPhase[]) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState<Set<PublicationValidationPhase>>(new Set(defaultPhases));
  const phases = PUBLICATION_PHASES_BY_TYPE[type];
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{T("pages.Publications.requestReworkFromThe")}</p>
      <div className="space-y-1.5">
        {phases.map((phase) => (
          <label key={phase} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={selected.has(phase)}
              onCheckedChange={(value) => {
                setSelected((previous) => {
                  const next = new Set(previous);
                  if (value === true) next.add(phase); else next.delete(phase);
                  return next;
                });
              }}
            />
            {phaseLabel(phase)}
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || selected.size === 0} onClick={() => onSubmit([...selected])}>
          {T("pages.Publications.sendBackForRetouching")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
      </div>
    </div>
  );
}

function ContentEditForm({
  publication,
  busy,
  onSubmit,
  onCancel,
}: {
  publication: Publication;
  busy: boolean;
  onSubmit: (content: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(publicationText(publication.content));
  const [mediaUrl, setMediaUrl] = useState(publicationMediaUrl(publication.content) ?? "");
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{T("pages.Publications.editContentDirectly")}</p>
      <Textarea
        aria-label={T("pages.Publications.publicationText")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={5}
      />
      {publication.type === "linkedin_text_media" ? (
        <Input
          aria-label={T("pages.Publications.mediaUrl")}
          placeholder={T("pages.Publications.mediaUrlPlaceholder")}
          value={mediaUrl}
          onChange={(event) => setMediaUrl(event.target.value)}
        />
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => onSubmit(mediaUrl.trim() ? { text, mediaUrl: mediaUrl.trim() } : { text })}
        >
          {T("pages.Publications.saveContent")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
      </div>
    </div>
  );
}

function CreatePublicationForm({ busy, onSubmit, onCancel }: {
  busy: boolean;
  onSubmit: (type: PublicationType, content: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<PublicationType>(PUBLICATION_TYPES[0]);
  const [text, setText] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const typeOptions: SelectPopoverOption[] = PUBLICATION_TYPES.map((value) => ({ value, label: value }));
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{T("pages.Publications.newPublication")}</p>
      <SelectPopover
        aria-label={T("pages.Publications.publicationType")}
        value={type}
        onValueChange={(value) => setType(value as PublicationType)}
        options={typeOptions}
      />
      <Textarea
        aria-label={T("pages.Publications.publicationText")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={4}
      />
      {type === "linkedin_text_media" ? (
        <Input
          aria-label={T("pages.Publications.mediaUrl")}
          placeholder={T("pages.Publications.mediaUrlPlaceholder")}
          value={mediaUrl}
          onChange={(event) => setMediaUrl(event.target.value)}
        />
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => onSubmit(type, mediaUrl.trim() ? { text, mediaUrl: mediaUrl.trim() } : { text })}
        >
          {T("pages.Publications.create")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
      </div>
    </div>
  );
}

export function Publications() {
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const [typeFilter, setTypeFilter] = useState<string>(ALL);
  const [view, setView] = useState<"list" | "timeline" | "calendar">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [showReworkForm, setShowReworkForm] = useState(false);
  const [showEditForm, setShowEditForm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => setBreadcrumbs([{ label: T("pages.Publications.publications") }]), [setBreadcrumbs]);

  const listKey = queryKeys.publications.list(selectedCompanyId ?? "");
  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: () => publicationsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });
  const listView = useQueryView(listQuery);

  const invalidateList = () => queryClient.invalidateQueries({ queryKey: listKey });

  const records = useMemo(() => {
    const all = listQuery.data ?? [];
    return all.filter((item) => (statusFilter === ALL || item.status === statusFilter) && (typeFilter === ALL || item.type === typeFilter));
  }, [listQuery.data, statusFilter, typeFilter]);

  const selected = records.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    setShowReworkForm(false);
    setShowEditForm(false);
  }, [selectedId]);

  function mutationErrorHandler(action: string) {
    return (err: unknown) => {
      setActionError(describeError(err, { action }).body);
      if (classifyError(err) === "conflict") invalidateList();
    };
  }

  const createMutation = useMutation({
    mutationFn: (input: { type: PublicationType; content: Record<string, unknown> }) =>
      publicationsApi.create(selectedCompanyId!, input),
    onSuccess: (created) => {
      setActionError(null);
      setShowCreate(false);
      invalidateList();
      setSelectedId(created.id);
    },
    onError: mutationErrorHandler(T("pages.Publications.createThisPublication")),
  });

  const startValidationMutation = useMutation({
    mutationFn: () => publicationsApi.startValidation(selectedCompanyId!, selected!.id, selected!.version),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.startValidation")),
  });

  const approvePhaseMutation = useMutation({
    mutationFn: (phase: PublicationValidationPhase) =>
      publicationsApi.approvePhase(selectedCompanyId!, selected!.id, selected!.version, phase),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.approveThisPhase")),
  });

  const reworkMutation = useMutation({
    mutationFn: (phases: PublicationValidationPhase[]) =>
      publicationsApi.requestRework(selectedCompanyId!, selected!.id, selected!.version, phases),
    onSuccess: () => { setActionError(null); setShowReworkForm(false); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.requestRework")),
  });

  const updateContentMutation = useMutation({
    mutationFn: (content: Record<string, unknown>) =>
      publicationsApi.updateContent(selectedCompanyId!, selected!.id, selected!.version, content),
    onSuccess: () => { setActionError(null); setShowEditForm(false); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.editContentDirectly")),
  });

  const authorizeSendMutation = useMutation({
    mutationFn: () => publicationsApi.authorizeSend(selectedCompanyId!, selected!.id, selected!.version),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.authorizeSend")),
  });

  const bulkApproveMutation = useMutation({
    mutationFn: (items: Publication[]) =>
      publicationsApi.bulkDecide(
        selectedCompanyId!,
        items
          .filter((item) => isPublicationValidationPhase(item.status))
          .map((item) => ({ id: item.id, expectedVersion: item.version, decision: "approve" as const, phase: item.status as PublicationValidationPhase })),
      ),
    onSuccess: () => { setActionError(null); setCheckedIds(new Set()); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.approveTheSelection")),
  });

  const bulkReworkMutation = useMutation({
    mutationFn: (items: Publication[]) =>
      publicationsApi.bulkDecide(
        selectedCompanyId!,
        items.map((item) => ({
          id: item.id,
          expectedVersion: item.version,
          decision: "rework" as const,
          affectedPhases: [...PUBLICATION_PHASES_BY_TYPE[item.type]],
        })),
      ),
    onSuccess: () => { setActionError(null); setCheckedIds(new Set()); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.requestReworkOnThe")),
  });

  const scheduleMutation = useMutation({
    mutationFn: ({ publication, scheduledAt }: { publication: Publication; scheduledAt: string }) =>
      publicationsApi.schedule(selectedCompanyId!, publication.id, publication.version, scheduledAt),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.changeDate")),
  });

  const checkedRecords = records.filter((item) => checkedIds.has(item.id));
  const checkedApprovable = checkedRecords.filter((item) => isPublicationValidationPhase(item.status));
  const busy = createMutation.isPending || startValidationMutation.isPending || approvePhaseMutation.isPending
    || reworkMutation.isPending || updateContentMutation.isPending || authorizeSendMutation.isPending
    || bulkApproveMutation.isPending || bulkReworkMutation.isPending;

  const statusOptions: SelectPopoverOption[] = [
    { value: ALL, label: T("pages.Publications.allStatuses") },
    ...PUBLICATION_PIPELINE_STATUSES.map((value) => ({ value, label: statusLabel(value) })),
    ...PUBLICATION_VALIDATION_PHASES.map((value) => ({ value, label: statusLabel(value) })),
  ];
  const typeOptions: SelectPopoverOption[] = [
    { value: ALL, label: T("pages.Publications.allTypes") },
    ...PUBLICATION_TYPES.map((value) => ({ value, label: value })),
  ];

  if (!selectedCompanyId) {
    return <EmptyState icon={FileText} message={T("pages.Publications.selectACompanyTo")} />;
  }

  if (listView.kind === "loading" || listView.kind === "reconnecting") return <PageSkeleton variant="detail" />;
  if (listView.kind === "error") {
    return (
      <QueryErrorState size="page" error={listView.error} action={T("pages.Publications.loadPublications")}
        onRetry={listView.retry} retrying={listView.isFetching} />
    );
  }

  return (
    <div className="flex h-full flex-col gap-3" data-testid="publications-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-foreground">{T("pages.Publications.publications")}</h1>
        <Button size="sm" onClick={() => setShowCreate((value) => !value)}>{T("pages.Publications.newPublication")}</Button>
      </div>

      {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}

      {showCreate ? (
        <CreatePublicationForm
          busy={createMutation.isPending}
          onSubmit={(type, content) => createMutation.mutate({ type, content })}
          onCancel={() => setShowCreate(false)}
        />
      ) : null}

      <Tabs value={view} onValueChange={(value) => setView(value as typeof view)}>
        <TabsList>
          <TabsTrigger value="list">{T("pages.Publications.viewList")}</TabsTrigger>
          <TabsTrigger value="timeline">{T("pages.Publications.viewTimeline")}</TabsTrigger>
          <TabsTrigger value="calendar">{T("pages.Publications.viewCalendar")}</TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <SelectPopover aria-label={T("pages.Publications.filterByStatus")} value={statusFilter} onValueChange={setStatusFilter} options={statusOptions} />
            <SelectPopover aria-label={T("pages.Publications.filterByType")} value={typeFilter} onValueChange={setTypeFilter} options={typeOptions} />
            {checkedRecords.length > 0 ? (
              <div className="ml-auto flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{T("pages.Publications.valueSelected", { value: checkedRecords.length })}</span>
                <Button size="sm" variant="outline" disabled={busy || checkedApprovable.length === 0}
                  onClick={() => bulkApproveMutation.mutate(checkedApprovable)}>
                  {T("pages.Publications.approveTheSelection")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => bulkReworkMutation.mutate(checkedRecords)}>
                  {T("pages.Publications.requestReworkOnThe")}
                </Button>
              </div>
            ) : null}
          </div>

          {records.length === 0 ? (
            <EmptyState icon={FileText} message={T("pages.Publications.noPublicationsYet")} />
          ) : (
            <ResizablePanelGroup className="min-h-[28rem] flex-1 rounded-md border border-border">
              <ResizablePanel defaultSize={40} minSize="280px">
                <div className="h-full overflow-y-auto">
                  {records.map((item) => (
                    <PublicationListRow
                      key={item.id}
                      publication={item}
                      selected={item.id === selectedId}
                      checked={checkedIds.has(item.id)}
                      onSelect={() => setSelectedId(item.id)}
                      onToggleCheck={(value) => {
                        setCheckedIds((previous) => {
                          const next = new Set(previous);
                          if (value) next.add(item.id); else next.delete(item.id);
                          return next;
                        });
                      }}
                    />
                  ))}
                </div>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize={60} minSize="320px">
                <div className="h-full overflow-y-auto p-4">
                  {!selected ? (
                    <p className="text-sm text-muted-foreground">{T("pages.Publications.selectAPublicationTo")}</p>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{selected.type}</Badge>
                        <Badge variant={statusBadgeVariant(selected.status)}>{statusLabel(selected.status)}</Badge>
                        <span className="text-xs text-muted-foreground">{T("pages.Publications.versionValue", { value: selected.version })}</span>
                      </div>

                      <PublicationMediaPreview content={selected.content} />
                      <p className="whitespace-pre-wrap text-sm text-foreground">
                        {publicationText(selected.content) || T("pages.Publications.noTextContent")}
                      </p>

                      <div className="flex flex-wrap gap-2">
                        {selected.status === "draft" ? (
                          <Button size="sm" disabled={busy} onClick={() => startValidationMutation.mutate()}>
                            {T("pages.Publications.startValidation")}
                          </Button>
                        ) : null}
                        {isPublicationValidationPhase(selected.status) ? (
                          <Button size="sm" disabled={busy} onClick={() => approvePhaseMutation.mutate(selected.status as PublicationValidationPhase)}>
                            {T("pages.Publications.approveThisPhase")}
                          </Button>
                        ) : null}
                        {selected.status === "send_authorization" ? (
                          <Button size="sm" disabled={busy} onClick={() => authorizeSendMutation.mutate()}>
                            {T("pages.Publications.authorizeSend")}
                          </Button>
                        ) : null}
                        {!TERMINAL_OUTCOMES.includes(selected.status) ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setShowReworkForm((value) => !value)}>
                            {T("pages.Publications.requestRework")}
                          </Button>
                        ) : null}
                        {!TERMINAL_OUTCOMES.includes(selected.status) ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setShowEditForm((value) => !value)}>
                            {T("pages.Publications.editContentDirectly")}
                          </Button>
                        ) : null}
                      </div>

                      {showReworkForm ? (
                        <ReworkForm
                          type={selected.type}
                          defaultPhases={isPublicationValidationPhase(selected.status) ? [selected.status as PublicationValidationPhase] : PUBLICATION_PHASES_BY_TYPE[selected.type]}
                          busy={reworkMutation.isPending}
                          onSubmit={(phases) => reworkMutation.mutate(phases)}
                          onCancel={() => setShowReworkForm(false)}
                        />
                      ) : null}

                      {showEditForm ? (
                        <ContentEditForm
                          publication={selected}
                          busy={updateContentMutation.isPending}
                          onSubmit={(content) => updateContentMutation.mutate(content)}
                          onCancel={() => setShowEditForm(false)}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          )}
        </TabsContent>

        <TabsContent value="timeline">
          <PublicationsTimeline
            publications={listQuery.data ?? []}
            busy={scheduleMutation.isPending}
            onSchedule={(publication, scheduledAt) => scheduleMutation.mutate({ publication, scheduledAt })}
          />
        </TabsContent>

        <TabsContent value="calendar">
          <PublicationsCalendar
            publications={listQuery.data ?? []}
            busy={scheduleMutation.isPending}
            onSchedule={(publication, scheduledAt) => scheduleMutation.mutate({ publication, scheduledAt })}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
