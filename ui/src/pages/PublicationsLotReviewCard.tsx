import { useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import {
  currentReviewStage,
  stagesForType,
  type PublicationStageId,
  type PublicationVerdictDecision,
} from "@paperclipai/shared";
import { t as T } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  isVideoMediaUrl,
  publicationMediaUrl,
  publicationStoryboard,
  publicationText,
  type Publication,
  type PublicationVerdict,
} from "@/api/publications";
import {
  PublicationMediaPreview,
  contentFromFields,
  fieldsFromContent,
  stageLabel,
  typeLabel,
} from "./Publications";

// MON-2096: one card of the Publications "Relecture" (lot review) tab — see
// PublicationsLotReview.tsx for the lot-level state and ADR 0042 context.

export type LotVerdictChoice = Extract<PublicationVerdictDecision, "approve" | "rework" | "reject">;

export interface LotDraft {
  decision: LotVerdictChoice | null;
  comment: string;
}

export const EMPTY_DRAFT: LotDraft = { decision: null, comment: "" };

/** AC8's own vocabulary ("storyboard, texte, image, vidéo"): the `media` stage reads as Image or Vidéo depending on what is actually there. */
function judgedStageLabel(item: Publication, stage: PublicationStageId): string {
  if (stage === "media") {
    const url = publicationMediaUrl(item.content);
    return url && isVideoMediaUrl(url) ? T("pages.Publications.stageVideo") : T("pages.Publications.stageImage");
  }
  return stageLabel(stage);
}

/** The column takes the colour of its verdict; it stays blue while none is set. */
const COLUMN_TINT: Record<LotVerdictChoice | "none", string> = {
  none: "blue",
  approve: "green",
  rework: "amber",
  reject: "red",
};

/** The most recent verdict against the stage under review, when it was a rework (AC9: previous comment + what changed). */
function latestReworkVerdict(verdicts: PublicationVerdict[] | undefined, stage: PublicationStageId | null): PublicationVerdict | null {
  if (!stage || !verdicts || verdicts.length === 0) return null;
  const forStage = verdicts.filter((entry) => entry.stage === stage);
  const last = forStage[forStage.length - 1];
  return last && last.decision === "rework" ? last : null;
}

function VerdictButton({
  choice,
  active,
  disabled,
  itemId,
  onClick,
}: {
  choice: LotVerdictChoice;
  active: boolean;
  disabled: boolean;
  itemId: string;
  onClick: () => void;
}) {
  const Icon = choice === "approve" ? Check : choice === "reject" ? X : Pencil;
  const label = choice === "approve"
    ? T("pages.Publications.lotVerdictApprove")
    : choice === "reject"
      ? T("pages.Publications.reject")
      : T("pages.Publications.lotVerdictCorrect");
  return (
    <Button
      type="button"
      variant={active ? "secondary" : "ghost"}
      className={`item-verdict-action h-10 px-2 ${choice === "approve" ? "col-span-2" : ""}`}
      data-verdict={choice}
      data-item-id={itemId}
      aria-pressed={active}
      aria-label={T("pages.Publications.lotVerdictAriaLabel", { verdict: label })}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </Button>
  );
}

function CardHeader({ item, stage, position, total }: {
  item: Publication;
  stage: PublicationStageId | null;
  position: number;
  total: number;
}) {
  const stages = stagesForType(item.type);
  const next = stage ? stages[stages.indexOf(stage) + 1] : undefined;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h2 className="text-sm font-semibold text-foreground">{T("pages.Publications.lotPosition", { position, total })}</h2>
        {stage && stages.length > 1 ? (
          <Badge variant="outline" data-testid="lot-review-stage-badge">{judgedStageLabel(item, stage)}</Badge>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{typeLabel(item.type)}</p>
      {next ? (
        <p className="text-xs text-muted-foreground" data-testid="lot-review-stage-hint">
          {T("pages.Publications.lotApprovalMovesToStage", { stage: judgedStageLabel(item, next) })}
        </p>
      ) : null}
    </div>
  );
}

function CardPreviousComment({
  item,
  stage,
  lastRework,
}: {
  item: Publication;
  stage: PublicationStageId | null;
  lastRework: PublicationVerdict | null;
}) {
  if (!lastRework) return null;
  const unchanged = !!stage && fieldsFromContent(item.type, item.content)[stage] === fieldsFromContent(item.type, lastRework.contentSnapshot)[stage];
  return (
    <div className="rounded-md border border-border bg-muted/40 p-2 text-xs" data-testid="lot-review-previous-comment">
      <p className="font-medium text-foreground">{T("pages.Publications.lotPreviousComment")}</p>
      {lastRework.comment ? <p className="mt-1 whitespace-pre-wrap text-foreground">{lastRework.comment}</p> : null}
      <p className="mt-1 text-muted-foreground">
        {unchanged ? T("pages.Publications.lotContentUnchangedSinceComment") : T("pages.Publications.lotContentChangedSinceComment")}
      </p>
    </div>
  );
}

function CardContent({ item }: { item: Publication }) {
  const text = publicationText(item.content);
  const storyboard = publicationStoryboard(item.content);
  const empty = text === "" && storyboard.length === 0 && publicationMediaUrl(item.content) === null;
  return (
    <div className="flex-1 space-y-3">
      <PublicationMediaPreview content={item.content} />
      {storyboard.length > 0 ? (
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-foreground">
          {storyboard.map((panel, index) => <li key={index}>{panel}</li>)}
        </ol>
      ) : null}
      {text !== "" ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{text}</p> : null}
      {empty ? <p className="text-sm text-muted-foreground">{T("pages.Publications.noTextContent")}</p> : null}
    </div>
  );
}

function CardContentEditor({
  item,
  stage,
  busy,
  onSave,
  onCancel,
}: {
  item: Publication;
  stage: PublicationStageId;
  busy: boolean;
  onSave: (base: Publication, content: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  // The version the reader opened: an agent's later write must conflict, not be overwritten.
  const [base] = useState(item);
  const [value, setValue] = useState(() => fieldsFromContent(item.type, item.content)[stage] ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      // Only the judged stage: another field in the write would reopen its own approval.
      await onSave(base, { [stage]: contentFromFields(base.type, { [stage]: value })[stage] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-2">
      <Textarea
        aria-label={stageLabel(stage)}
        className="flex-1 bg-background"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        rows={14}
      />
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <Button type="button" disabled={busy || saving || value.trim() === ""} onClick={handleSave}>
        {T("pages.Publications.lotKeepMyVersion")}
      </Button>
      <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>{T("pages.Publications.cancel")}</Button>
    </div>
  );
}

function CardVerdictSection({
  itemId,
  position,
  draft,
  busy,
  onEdit,
  onSetDecision,
  onSetComment,
}: {
  itemId: string;
  position: number;
  draft: LotDraft;
  busy: boolean;
  /** Absent when the judged stage is not text. */
  onEdit?: () => void;
  onSetDecision: (decision: LotVerdictChoice | null) => void;
  onSetComment: (comment: string) => void;
}) {
  const commentRequired = draft.decision === "rework" || draft.decision === "reject";
  return (
    <>
      <div role="group" aria-label={T("pages.Publications.lotVerdictGroup", { value: position })} className="grid grid-cols-2 gap-1.5">
        <VerdictButton choice="approve" itemId={itemId} active={draft.decision === "approve"} disabled={busy}
          onClick={() => onSetDecision(draft.decision === "approve" ? null : "approve")} />
        <VerdictButton choice="rework" itemId={itemId} active={draft.decision === "rework"} disabled={busy}
          onClick={() => onSetDecision(draft.decision === "rework" ? null : "rework")} />
        <VerdictButton choice="reject" itemId={itemId} active={draft.decision === "reject"} disabled={busy}
          onClick={() => onSetDecision(draft.decision === "reject" ? null : "reject")} />
      </div>
      {draft.decision ? (
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground" htmlFor={`lot-comment-${itemId}`}>
            {draft.decision === "rework"
              ? T("pages.Publications.lotCorrectionComment")
              : draft.decision === "reject"
                ? T("pages.Publications.lotRejectionComment")
                : T("pages.Publications.lotOptionalComment")}
          </label>
          <Textarea
            id={`lot-comment-${itemId}`}
            aria-required={commentRequired}
            value={draft.comment}
            onChange={(event) => onSetComment(event.target.value)}
            className="bg-background"
            rows={3}
          />
        </div>
      ) : null}
      {draft.decision === "rework" && onEdit ? (
        <Button type="button" variant="outline" disabled={busy} onClick={onEdit}>{T("pages.Publications.lotEditMyself")}</Button>
      ) : null}
    </>
  );
}

export function LotReviewCard({
  item,
  position,
  total,
  draft,
  verdicts,
  busy,
  failure,
  editing,
  onEditingChange,
  onSetDecision,
  onSetComment,
  onSaveContent,
}: {
  item: Publication;
  position: number;
  total: number;
  draft: LotDraft;
  verdicts: PublicationVerdict[] | undefined;
  busy: boolean;
  failure: string | null;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onSetDecision: (decision: LotVerdictChoice | null) => void;
  onSetComment: (comment: string) => void;
  onSaveContent: (base: Publication, content: Record<string, unknown>) => Promise<void>;
}) {
  const stage = currentReviewStage(item);
  const tint = COLUMN_TINT[draft.decision ?? "none"];

  return (
    <article
      className="flex min-w-0 snap-start flex-col gap-3 rounded-lg border p-3"
      style={{ backgroundColor: `var(--decision-card-tint-${tint}-bg)`, borderColor: `var(--decision-card-tint-${tint}-border)` }}
      data-testid="lot-review-card"
      data-publication-id={item.id}
    >
      <CardHeader item={item} stage={stage} position={position} total={total} />
      <CardPreviousComment item={item} stage={stage} lastRework={latestReworkVerdict(verdicts, stage)} />
      {editing && stage ? (
        <CardContentEditor item={item} stage={stage} busy={busy} onSave={onSaveContent} onCancel={() => onEditingChange(false)} />
      ) : (
        <>
          <CardContent item={item} />
          <CardVerdictSection
            itemId={item.id}
            position={position}
            draft={draft}
            busy={busy}
            onEdit={stage === "media" ? undefined : () => onEditingChange(true)}
            onSetDecision={onSetDecision}
            onSetComment={onSetComment}
          />
        </>
      )}
      {failure ? <p role="alert" className="text-xs text-destructive" data-testid="lot-review-item-failure">{failure}</p> : null}
    </article>
  );
}
