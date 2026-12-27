import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import {
  CONTENT_STAGE_PIPELINE_STATUSES,
  CONTENT_STAGE_PUBLICATION_TYPES,
  currentReviewStage,
  stagesForType,
  type ContentStagePublicationType,
  type ContentStageStatus,
  type PublicationStageId,
  type PublicationVerdictDecision,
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
  publicationStoryboard,
  publicationText,
  publicationsApi,
  type BulkPublicationDecision,
  type Publication,
} from "@/api/publications";
import { PublicationsCalendar, PublicationsTimeline, formatPublicationDate, fromDatetimeLocalValue, toDatetimeLocalValue } from "./PublicationsSchedule";
import { PublicationsLotReview } from "./PublicationsLotReview";

// MON-2105 (ADR 0042): cutover of the Publications page from the V1
// media_review/editorial_review phase model to the content-stage model
// (packages/shared/src/microvac/publication-content-stages.ts) served by
// MON-2104's routes (server/src/microvac/publications/routes.ts). No
// compatibility layer: the old phases, "approve-phase", "request-rework" and
// "authorize-send" are gone from ui/src, replaced by approve/rework/reject/
// reopen verdicts and the "plan" action that authorizes + dates a send in one
// step. The rework/reject comment is no longer fire-and-forget: it is kept in
// the append-only verdict log (MON-2103) and shown back on the page.

const ALL = "all";

const REVIEW_STATUSES: readonly ContentStageStatus[] = ["text_review", "media_review", "storyboard_review"];
const ALL_STATUSES: readonly ContentStageStatus[] = [...CONTENT_STAGE_PIPELINE_STATUSES, ...REVIEW_STATUSES];
const TERMINAL_OUTCOMES: readonly ContentStageStatus[] = ["published", "to_verify", "failed"];

export function statusLabel(status: ContentStageStatus): string {
  switch (status) {
    case "draft": return T("pages.Publications.statusDraft");
    case "in_production": return T("pages.Publications.statusInProduction");
    case "text_review": return T("pages.Publications.statusTextReview");
    case "media_review": return T("pages.Publications.statusMediaReview");
    case "storyboard_review": return T("pages.Publications.statusStoryboardReview");
    case "rejected": return T("pages.Publications.statusRejected");
    case "send_authorization": return T("pages.Publications.statusSendAuthorization");
    case "scheduled": return T("pages.Publications.statusScheduled");
    case "published": return T("pages.Publications.statusPublished");
    case "to_verify": return T("pages.Publications.statusToVerify");
    case "failed": return T("pages.Publications.statusFailed");
    default: return status;
  }
}

export function statusBadgeVariant(status: ContentStageStatus): "outline" | "secondary" | "default" | "destructive" {
  if (status === "failed" || status === "rejected") return "destructive";
  if (status === "published") return "default";
  if (status === "draft") return "outline";
  return "secondary";
}

export function typeLabel(type: ContentStagePublicationType): string {
  switch (type) {
    case "linkedin_text": return T("pages.Publications.typeLinkedinText");
    case "linkedin_text_media": return T("pages.Publications.typeLinkedinTextMedia");
    case "bluesky_text": return T("pages.Publications.typeBlueskyText");
    case "short_video": return T("pages.Publications.typeShortVideo");
    default: return type;
  }
}

export function stageLabel(stage: PublicationStageId): string {
  switch (stage) {
    case "text": return T("pages.Publications.stageText");
    case "media": return T("pages.Publications.stageMedia");
    case "storyboard": return T("pages.Publications.stageStoryboard");
    default: return stage;
  }
}

export function verdictDecisionLabel(decision: PublicationVerdictDecision): string {
  switch (decision) {
    case "approve": return T("pages.Publications.verdictApprove");
    case "rework": return T("pages.Publications.verdictRework");
    case "reject": return T("pages.Publications.verdictReject");
    case "reopen": return T("pages.Publications.verdictReopen");
    default: return decision;
  }
}

/** The opaque `content` keys this page knows how to edit, by stage (ADR 0042: `text`, `media`, `storyboard`). */
export function fieldsFromContent(type: ContentStagePublicationType, content: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const stage of stagesForType(type)) {
    if (stage === "storyboard") fields[stage] = publicationStoryboard(content).join("\n");
    else if (stage === "media") fields[stage] = publicationMediaUrl(content) ?? "";
    else fields[stage] = publicationText(content);
  }
  return fields;
}

/** Only ever sends the stage fields this publication type has: the server merges the rest in untouched. */
export function contentFromFields(type: ContentStagePublicationType, fields: Record<string, string>): Record<string, unknown> {
  const content: Record<string, unknown> = {};
  for (const stage of stagesForType(type)) {
    const raw = fields[stage] ?? "";
    if (stage === "storyboard") {
      content.storyboard = raw.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    } else if (stage === "media") {
      if (raw.trim() !== "") content.media = raw.trim();
    } else {
      content.text = raw;
    }
  }
  return content;
}

export function StageContentInputs({
  type,
  values,
  onChange,
}: {
  type: ContentStagePublicationType;
  values: Record<string, string>;
  onChange: (stage: PublicationStageId, value: string) => void;
}) {
  return (
    <>
      {stagesForType(type).map((stage) => {
        if (stage === "storyboard") {
          return (
            <Textarea
              key={stage}
              aria-label={T("pages.Publications.stageStoryboard")}
              placeholder={T("pages.Publications.storyboardPlaceholder")}
              value={values[stage] ?? ""}
              onChange={(event) => onChange(stage, event.target.value)}
              rows={4}
            />
          );
        }
        if (stage === "media") {
          return (
            <Input
              key={stage}
              aria-label={T("pages.Publications.mediaUrl")}
              placeholder={T("pages.Publications.mediaUrlPlaceholder")}
              value={values[stage] ?? ""}
              onChange={(event) => onChange(stage, event.target.value)}
            />
          );
        }
        return (
          <Textarea
            key={stage}
            aria-label={T("pages.Publications.publicationText")}
            value={values[stage] ?? ""}
            onChange={(event) => onChange(stage, event.target.value)}
            rows={type === "short_video" ? 3 : 5}
          />
        );
      })}
    </>
  );
}

/** Plan decision 26: an inline preview, not a bare link. */
export function PublicationMediaPreview({ content }: { content: Record<string, unknown> }) {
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
          <Badge variant="outline">{typeLabel(publication.type)}</Badge>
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

/** Comment box shared by rework (comment required) and reject (comment required). */
function VerdictCommentForm({
  title,
  submitLabel,
  busy,
  commentRequired,
  onSubmit,
  onCancel,
}: {
  title: string;
  submitLabel: string;
  busy: boolean;
  commentRequired: boolean;
  onSubmit: (comment: string) => void;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState("");
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <Textarea
        aria-label={T("pages.Publications.verdictComment")}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        rows={3}
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || (commentRequired && comment.trim() === "")} onClick={() => onSubmit(comment.trim())}>
          {submitLabel}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
      </div>
    </div>
  );
}

/** ADR 0042: `/plan` is the one human action that authorizes sending and sets its date, atomically. */
function PlanSendForm({ busy, onSubmit }: { busy: boolean; onSubmit: (scheduledAtIso: string) => void }) {
  const [value, setValue] = useState(() => toDatetimeLocalValue(new Date().toISOString()));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3">
      <span className="text-sm font-medium text-foreground">{T("pages.Publications.planSend")}</span>
      <input
        type="datetime-local"
        aria-label={T("pages.Publications.scheduledDate")}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      />
      <Button size="sm" disabled={busy || !value} onClick={() => onSubmit(fromDatetimeLocalValue(value))}>
        {T("pages.Publications.planSend")}
      </Button>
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
  const [fields, setFields] = useState<Record<string, string>>(() => fieldsFromContent(publication.type, publication.content));
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{T("pages.Publications.editContentDirectly")}</p>
      <StageContentInputs
        type={publication.type}
        values={fields}
        onChange={(stage, value) => setFields((previous) => ({ ...previous, [stage]: value }))}
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => onSubmit(contentFromFields(publication.type, fields))}>
          {T("pages.Publications.saveContent")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
      </div>
    </div>
  );
}

function CreatePublicationForm({ busy, onSubmit, onCancel }: {
  busy: boolean;
  onSubmit: (type: ContentStagePublicationType, content: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<ContentStagePublicationType>(CONTENT_STAGE_PUBLICATION_TYPES[0]);
  const [fields, setFields] = useState<Record<string, string>>(() => fieldsFromContent(CONTENT_STAGE_PUBLICATION_TYPES[0], {}));
  const typeOptions: SelectPopoverOption[] = CONTENT_STAGE_PUBLICATION_TYPES.map((value) => ({ value, label: typeLabel(value) }));
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{T("pages.Publications.newPublication")}</p>
      <SelectPopover
        aria-label={T("pages.Publications.publicationType")}
        value={type}
        onValueChange={(value) => {
          const next = value as ContentStagePublicationType;
          setType(next);
          setFields(fieldsFromContent(next, {}));
        }}
        options={typeOptions}
      />
      <StageContentInputs type={type} values={fields} onChange={(stage, value) => setFields((previous) => ({ ...previous, [stage]: value }))} />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => onSubmit(type, contentFromFields(type, fields))}>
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
  const [view, setView] = useState<"review" | "list" | "timeline" | "calendar">("review");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [verdictForm, setVerdictForm] = useState<"rework" | "reject" | null>(null);
  const [showEditForm, setShowEditForm] = useState(false);
  const [showBulkReworkForm, setShowBulkReworkForm] = useState(false);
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
  const reviewStage = selected ? currentReviewStage(selected) : null;

  useEffect(() => {
    setVerdictForm(null);
    setShowEditForm(false);
  }, [selectedId]);

  const verdictsKey = queryKeys.publications.verdicts(selected?.id ?? "");
  const verdictsQuery = useQuery({
    queryKey: verdictsKey,
    queryFn: () => publicationsApi.listVerdicts(selectedCompanyId!, selected!.id),
    enabled: !!selectedCompanyId && !!selected,
  });
  const invalidateVerdicts = () => queryClient.invalidateQueries({ queryKey: verdictsKey });

  function mutationErrorHandler(action: string) {
    return (err: unknown) => {
      setActionError(describeError(err, { action }).body);
      if (classifyError(err) === "conflict") invalidateList();
    };
  }

  const createMutation = useMutation({
    mutationFn: (input: { type: ContentStagePublicationType; content: Record<string, unknown> }) =>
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
    onSuccess: () => { setActionError(null); invalidateList(); invalidateVerdicts(); },
    onError: mutationErrorHandler(T("pages.Publications.submitForReview")),
  });

  const approveMutation = useMutation({
    mutationFn: () => publicationsApi.approve(selectedCompanyId!, selected!.id, selected!.version),
    onSuccess: () => { setActionError(null); invalidateList(); invalidateVerdicts(); },
    onError: mutationErrorHandler(T("pages.Publications.approveThisStage")),
  });

  const reworkMutation = useMutation({
    mutationFn: (comment: string) => publicationsApi.rework(selectedCompanyId!, selected!.id, selected!.version, comment),
    onSuccess: () => { setActionError(null); setVerdictForm(null); invalidateList(); invalidateVerdicts(); },
    onError: mutationErrorHandler(T("pages.Publications.requestRework")),
  });

  const rejectMutation = useMutation({
    mutationFn: (comment: string) => publicationsApi.reject(selectedCompanyId!, selected!.id, selected!.version, comment),
    onSuccess: () => { setActionError(null); setVerdictForm(null); invalidateList(); invalidateVerdicts(); },
    onError: mutationErrorHandler(T("pages.Publications.reject")),
  });

  const reopenMutation = useMutation({
    mutationFn: () => publicationsApi.reopen(selectedCompanyId!, selected!.id, selected!.version),
    onSuccess: () => { setActionError(null); invalidateList(); invalidateVerdicts(); },
    onError: mutationErrorHandler(T("pages.Publications.reopen")),
  });

  const planMutation = useMutation({
    mutationFn: (scheduledAtIso: string) => publicationsApi.plan(selectedCompanyId!, selected!.id, selected!.version, scheduledAtIso),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.planSend")),
  });

  const updateContentMutation = useMutation({
    mutationFn: (content: Record<string, unknown>) =>
      publicationsApi.updateContent(selectedCompanyId!, selected!.id, selected!.version, content),
    onSuccess: () => { setActionError(null); setShowEditForm(false); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.editContentDirectly")),
  });

  const bulkApproveMutation = useMutation({
    mutationFn: (items: Publication[]) =>
      publicationsApi.bulkDecide(
        selectedCompanyId!,
        items.map((item) => ({ id: item.id, expectedVersion: item.version, decision: "approve" as const })),
      ),
    onSuccess: () => { setActionError(null); setCheckedIds(new Set()); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.approveTheSelection")),
  });

  const bulkReworkMutation = useMutation({
    mutationFn: ({ items, comment }: { items: Publication[]; comment: string }) =>
      publicationsApi.bulkDecide(
        selectedCompanyId!,
        items.map((item) => ({ id: item.id, expectedVersion: item.version, decision: "rework" as const, comment })),
      ),
    onSuccess: () => { setActionError(null); setCheckedIds(new Set()); setShowBulkReworkForm(false); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.requestReworkOnThe")),
  });

  const scheduleMutation = useMutation({
    mutationFn: ({ publication, scheduledAt }: { publication: Publication; scheduledAt: string }) =>
      publicationsApi.schedule(selectedCompanyId!, publication.id, publication.version, scheduledAt),
    onSuccess: () => { setActionError(null); invalidateList(); },
    onError: mutationErrorHandler(T("pages.Publications.changeDate")),
  });

  // MON-2096: the lot review board submits a mixed batch of decisions in one
  // call (server endpoint already supports it, see `bulkDecide` above) and
  // edits a single item's content in place — both independent of the
  // single-item selection state this page otherwise uses.
  async function submitLotDecisions(decisions: BulkPublicationDecision[]) {
    const response = await publicationsApi.bulkDecide(selectedCompanyId!, decisions);
    invalidateList();
    return response;
  }

  async function updateLotItemContent(item: Publication, content: Record<string, unknown>) {
    const updated = await publicationsApi.updateContent(selectedCompanyId!, item.id, item.version, content);
    invalidateList();
    return updated;
  }

  const checkedRecords = records.filter((item) => checkedIds.has(item.id));
  const checkedApprovable = checkedRecords.filter((item) => currentReviewStage(item) !== null);
  const busy = createMutation.isPending || startValidationMutation.isPending || approveMutation.isPending
    || reworkMutation.isPending || rejectMutation.isPending || reopenMutation.isPending || planMutation.isPending
    || updateContentMutation.isPending || bulkApproveMutation.isPending || bulkReworkMutation.isPending;

  const statusOptions: SelectPopoverOption[] = [
    { value: ALL, label: T("pages.Publications.allStatuses") },
    ...ALL_STATUSES.map((value) => ({ value, label: statusLabel(value) })),
  ];
  const typeOptions: SelectPopoverOption[] = [
    { value: ALL, label: T("pages.Publications.allTypes") },
    ...CONTENT_STAGE_PUBLICATION_TYPES.map((value) => ({ value, label: typeLabel(value) })),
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
          <TabsTrigger value="review">{T("pages.Publications.viewReview")}</TabsTrigger>
          <TabsTrigger value="list">{T("pages.Publications.viewList")}</TabsTrigger>
          <TabsTrigger value="timeline">{T("pages.Publications.viewTimeline")}</TabsTrigger>
          <TabsTrigger value="calendar">{T("pages.Publications.viewCalendar")}</TabsTrigger>
        </TabsList>

        <TabsContent value="review">
          <PublicationsLotReview
            companyId={selectedCompanyId}
            publications={listQuery.data ?? []}
            busy={busy}
            onSubmitDecisions={submitLotDecisions}
            onUpdateContent={updateLotItemContent}
          />
        </TabsContent>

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
                <Button size="sm" variant="outline" disabled={busy || checkedApprovable.length === 0}
                  onClick={() => setShowBulkReworkForm((value) => !value)}>
                  {T("pages.Publications.requestReworkOnThe")}
                </Button>
              </div>
            ) : null}
          </div>

          {showBulkReworkForm ? (
            <VerdictCommentForm
              title={T("pages.Publications.requestReworkOnThe")}
              submitLabel={T("pages.Publications.sendBackForRetouching")}
              busy={bulkReworkMutation.isPending}
              commentRequired
              onSubmit={(comment) => bulkReworkMutation.mutate({ items: checkedApprovable, comment })}
              onCancel={() => setShowBulkReworkForm(false)}
            />
          ) : null}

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
                        <Badge variant="outline">{typeLabel(selected.type)}</Badge>
                        <Badge variant={statusBadgeVariant(selected.status)}>{statusLabel(selected.status)}</Badge>
                        <span className="text-xs text-muted-foreground">{T("pages.Publications.versionValue", { value: selected.version })}</span>
                        {selected.status === "scheduled" && selected.scheduledAt ? (
                          <span className="text-xs font-medium text-foreground" data-testid="publication-send-date">
                            {T("pages.Publications.sendDateValue", { value: formatPublicationDate(selected.scheduledAt) })}
                          </span>
                        ) : null}
                      </div>

                      <PublicationMediaPreview content={selected.content} />
                      <p className="whitespace-pre-wrap text-sm text-foreground">
                        {publicationText(selected.content) || T("pages.Publications.noTextContent")}
                      </p>

                      <div className="flex flex-wrap gap-2">
                        {selected.status === "draft" || selected.status === "in_production" ? (
                          <Button size="sm" disabled={busy} onClick={() => startValidationMutation.mutate()}>
                            {T("pages.Publications.submitForReview")}
                          </Button>
                        ) : null}
                        {reviewStage ? (
                          <Button size="sm" disabled={busy} onClick={() => approveMutation.mutate()}>
                            {T("pages.Publications.approveThisStage")}
                          </Button>
                        ) : null}
                        {reviewStage ? (
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => setVerdictForm((value) => (value === "rework" ? null : "rework"))}>
                            {T("pages.Publications.requestRework")}
                          </Button>
                        ) : null}
                        {reviewStage ? (
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => setVerdictForm((value) => (value === "reject" ? null : "reject"))}>
                            {T("pages.Publications.reject")}
                          </Button>
                        ) : null}
                        {selected.status === "rejected" ? (
                          <Button size="sm" disabled={busy} onClick={() => reopenMutation.mutate()}>
                            {T("pages.Publications.reopen")}
                          </Button>
                        ) : null}
                        {!TERMINAL_OUTCOMES.includes(selected.status) ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setShowEditForm((value) => !value)}>
                            {T("pages.Publications.editContentDirectly")}
                          </Button>
                        ) : null}
                      </div>

                      {selected.status === "send_authorization" ? (
                        <PlanSendForm busy={planMutation.isPending} onSubmit={(iso) => planMutation.mutate(iso)} />
                      ) : null}

                      {verdictForm === "rework" ? (
                        <VerdictCommentForm
                          title={T("pages.Publications.requestRework")}
                          submitLabel={T("pages.Publications.sendBackForRetouching")}
                          busy={reworkMutation.isPending}
                          commentRequired
                          onSubmit={(comment) => reworkMutation.mutate(comment)}
                          onCancel={() => setVerdictForm(null)}
                        />
                      ) : null}

                      {verdictForm === "reject" ? (
                        <VerdictCommentForm
                          title={T("pages.Publications.reject")}
                          submitLabel={T("pages.Publications.confirmReject")}
                          busy={rejectMutation.isPending}
                          commentRequired
                          onSubmit={(comment) => rejectMutation.mutate(comment)}
                          onCancel={() => setVerdictForm(null)}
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

                      <div className="space-y-1.5 border-t border-border pt-3">
                        <p className="text-sm font-medium text-foreground">{T("pages.Publications.verdictHistory")}</p>
                        {(verdictsQuery.data ?? []).length === 0 ? (
                          <p className="text-xs text-muted-foreground">{T("pages.Publications.noVerdictsYet")}</p>
                        ) : (
                          <ul className="space-y-1.5" data-testid="publication-verdict-list">
                            {(verdictsQuery.data ?? []).map((verdict) => (
                              <li key={verdict.id} className="rounded-md border border-border p-2 text-xs" data-testid="publication-verdict-row">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="outline">{stageLabel(verdict.stage)}</Badge>
                                  <span className="font-medium text-foreground">{verdictDecisionLabel(verdict.decision)}</span>
                                  <span className="text-muted-foreground">{formatPublicationDate(verdict.createdAt)}</span>
                                </div>
                                {verdict.comment ? <p className="mt-1 whitespace-pre-wrap text-foreground">{verdict.comment}</p> : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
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
