import { useEffect, useState } from "react";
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
  type Publication,
  type PublicationVerdict,
} from "@/api/publications";
import {
  PublicationMediaPreview,
  StageContentInputs,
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

/** What approving the judged stage does next (AC8: "rien ne laisse croire qu'approuver publie"). */
function approvalEffectMessage(item: Publication, stage: PublicationStageId): string {
  const stages = stagesForType(item.type);
  const next = stages[stages.indexOf(stage) + 1];
  return next
    ? T("pages.Publications.lotApprovalMovesToStage", { stage: judgedStageLabel(item, next) })
    : T("pages.Publications.lotApprovalMovesToPlanning");
}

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
      size="sm"
      variant={active ? "secondary" : "ghost"}
      className="item-verdict-action"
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

function CardStageInfo({ item, stage }: { item: Publication; stage: PublicationStageId | null }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">{typeLabel(item.type)}</Badge>
        {stage ? <Badge variant="outline" data-testid="lot-review-stage-badge">{judgedStageLabel(item, stage)}</Badge> : null}
      </div>
      {stage ? (
        <p className="text-xs text-muted-foreground" data-testid="lot-review-stage-hint">
          {T("pages.Publications.lotStageJudged", { stage: judgedStageLabel(item, stage) })}
          {" — "}
          {approvalEffectMessage(item, stage)}
        </p>
      ) : null}
    </>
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

function CardContentEditor({
  item,
  busy,
  onSaveContent,
}: {
  item: Publication;
  busy: boolean;
  onSaveContent: (content: Record<string, unknown>) => Promise<void>;
}) {
  const [fields, setFields] = useState<Record<string, string>>(() => fieldsFromContent(item.type, item.content));
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setFields(fieldsFromContent(item.type, item.content));
  }, [item.id, item.version, item.type, item.content]);

  const dirty = JSON.stringify(fields) !== JSON.stringify(fieldsFromContent(item.type, item.content));

  async function handleSave() {
    setSavingEdit(true);
    setEditError(null);
    try {
      await onSaveContent(contentFromFields(item.type, fields));
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <StageContentInputs
        type={item.type}
        values={fields}
        onChange={(fieldStage, value) => setFields((previous) => ({ ...previous, [fieldStage]: value }))}
      />
      {dirty ? (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy || savingEdit} onClick={handleSave}>
            {T("pages.Publications.saveContent")}
          </Button>
          {editError ? <span role="alert" className="text-xs text-destructive">{editError}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function CardVerdictSection({
  itemId,
  draft,
  busy,
  onSetDecision,
  onSetComment,
}: {
  itemId: string;
  draft: LotDraft;
  busy: boolean;
  onSetDecision: (decision: LotVerdictChoice | null) => void;
  onSetComment: (comment: string) => void;
}) {
  const commentRequired = draft.decision === "rework" || draft.decision === "reject";
  const commentMissing = commentRequired && draft.comment.trim() === "";
  return (
    <>
      <div role="group" aria-label={T("pages.Publications.lotVerdictAriaLabel", { verdict: "" })} className="flex flex-wrap gap-1.5">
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
            rows={2}
          />
          {commentMissing ? <p role="alert" className="text-xs text-destructive">{T("pages.Publications.lotCommentRequired")}</p> : null}
        </div>
      ) : null}
    </>
  );
}

export function LotReviewCard({
  item,
  draft,
  verdicts,
  busy,
  failure,
  onSetDecision,
  onSetComment,
  onSaveContent,
}: {
  item: Publication;
  draft: LotDraft;
  verdicts: PublicationVerdict[] | undefined;
  busy: boolean;
  failure: string | null;
  onSetDecision: (decision: LotVerdictChoice | null) => void;
  onSetComment: (comment: string) => void;
  onSaveContent: (content: Record<string, unknown>) => Promise<void>;
}) {
  const stage = currentReviewStage(item);
  const lastRework = latestReworkVerdict(verdicts, stage);

  return (
    <div
      className="flex w-[85vw] flex-shrink-0 snap-start flex-col gap-2.5 rounded-lg border border-border bg-card p-3 sm:w-80 xl:w-auto xl:min-w-0"
      data-testid="lot-review-card"
      data-publication-id={item.id}
    >
      <CardStageInfo item={item} stage={stage} />
      <CardPreviousComment item={item} stage={stage} lastRework={lastRework} />
      <PublicationMediaPreview content={item.content} />
      <CardContentEditor item={item} busy={busy} onSaveContent={onSaveContent} />
      <CardVerdictSection itemId={item.id} draft={draft} busy={busy} onSetDecision={onSetDecision} onSetComment={onSetComment} />
      {failure ? <p role="alert" className="text-xs text-destructive" data-testid="lot-review-item-failure">{failure}</p> : null}
    </div>
  );
}
