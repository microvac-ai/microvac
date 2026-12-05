import { useQueryView } from "@/components/QueryView";
import { describeError } from "@/api/errors";
import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { ExecutionBlocker } from "@paperclipai/shared";
import { issuesApi } from "../api/issues";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { NativeSelect } from "./ui/select";
import { t as T } from "@/i18n";

export function WorkspaceReconstructionRecovery({ issueId, blocker, canManage, onRecorded }: {
  issueId: string; blocker: ExecutionBlocker; canManage: boolean; onRecorded: () => void;
}) {
  const id = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const [missingWork, setMissingWork] = useState("");
  const [outcomeEvidence, setOutcomeEvidence] = useState("");
  const [actionOutcome, setActionOutcome] = useState<"completed" | "not_performed" | "mixed">("mixed");
  const [acknowledged, setAcknowledged] = useState(false);
  const files = useQuery({ queryKey: queryKeys.issues.attachments(issueId),
    queryFn: () => issuesApi.listAttachments(issueId), enabled: canManage });
  const filesView = useQueryView(files);
  const currentSelection = selected.filter(id => files.data?.some(file => file.id === id));
  const submit = useMutation({
    mutationFn: () => issuesApi.reconstructWorkspace(issueId, {
      actionId: blocker.recoveryActionId!, runId: blocker.runId!, expectedStatusVersion: blocker.workspaceRecoveryStatusVersion!,
      attachmentIds: currentSelection, missingWork: missingWork.trim(), actionOutcome, outcomeEvidence: outcomeEvidence.trim(), acknowledgeLostWork: true,
    }), onSuccess: onRecorded,
  });
  return <details className="w-full">
    <summary className="cursor-pointer">{T("components.WorkspaceReconstructionRecovery.continueFromSavedSources")}</summary>
    <p>{T("components.WorkspaceReconstructionRecovery.theOriginalWorkspaceWas")}</p>
    {canManage ? <div className="flex flex-col gap-2">
      <p>{T("components.WorkspaceReconstructionRecovery.selectTaskAttachmentsTo", { product: "Paperclip" })}</p>
      <fieldset disabled={submit.isPending} className="flex flex-col gap-2">
        <legend>{T("components.WorkspaceReconstructionRecovery.savedSourceAttachments")}</legend>
        {files.data?.map(file => <div key={file.id} className="flex items-center gap-2">
          <Checkbox id={`${id}-${file.id}`} checked={selected.includes(file.id)} onCheckedChange={checked =>
            setSelected(current => checked === true ? [...current, file.id] : current.filter(value => value !== file.id))} />
          <Label htmlFor={`${id}-${file.id}`}>{file.originalFilename ?? T("components.WorkspaceReconstructionRecovery.attachment")} {T("components.WorkspaceReconstructionRecovery.bytesizeBytes", { byteSize: file.byteSize })}</Label>
        </div>)}
        {files.isPending && <p>{T("components.WorkspaceReconstructionRecovery.loadingSavedAttachments")}</p>}
        {files.data?.length === 0 && <p>{T("components.WorkspaceReconstructionRecovery.attachTheSurvivingSource")}</p>}
        <Label htmlFor={`${id}-missing`}>{T("components.WorkspaceReconstructionRecovery.missingWorkAndReconstruction")}</Label>
        <Textarea id={`${id}-missing`} maxLength={12000} value={missingWork} onChange={event => setMissingWork(event.target.value)} />
        <Label htmlFor={`${id}-outcome`}>{T("components.WorkspaceReconstructionRecovery.previouslyCompletedExternalActions")}</Label>
        <NativeSelect id={`${id}-outcome`} value={actionOutcome} onChange={event => setActionOutcome(event.target.value as typeof actionOutcome)}>
          <option value="mixed">{T("components.WorkspaceReconstructionRecovery.someCompletedSomeNot")}</option>
          <option value="not_performed">{T("components.WorkspaceReconstructionRecovery.nonePerformed")}</option>
          <option value="completed">{T("components.WorkspaceReconstructionRecovery.allCompleted")}</option>
        </NativeSelect>
        <Label htmlFor={`${id}-evidence`}>{T("components.WorkspaceReconstructionRecovery.evidenceAndActionsThat")}</Label>
        <Textarea id={`${id}-evidence`} maxLength={12000} value={outcomeEvidence} onChange={event => setOutcomeEvidence(event.target.value)} />
        <div className="flex items-center gap-2">
          <Checkbox id={`${id}-ack`} checked={acknowledged} onCheckedChange={checked => setAcknowledged(checked === true)} />
          <Label htmlFor={`${id}-ack`}>{T("components.WorkspaceReconstructionRecovery.continueFromTheseSources")}</Label>
        </div>
      </fieldset>
      <div className="flex justify-end">
        <Button disabled={submit.isPending || !acknowledged || currentSelection.length === 0 || missingWork.trim().length < 20 || outcomeEvidence.trim().length < 20}
          onClick={() => submit.mutate()}>{submit.isPending ? T("components.WorkspaceReconstructionRecovery.queuing") : T("components.WorkspaceReconstructionRecovery.rebuildAndContinue")}</Button>
      </div>
      {(filesView.kind === "error") && <p role="alert" className="text-destructive">{describeError(files.error).body}</p>}
      {submit.error && <p role="alert" className="text-destructive">{describeError(submit.error).body}</p>}
    </div> : <p>{T("components.WorkspaceReconstructionRecovery.aBoardMemberWith")}</p>}
  </details>;
}
