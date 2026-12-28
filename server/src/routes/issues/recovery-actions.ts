import type { Router } from "express";
import {
  confirmNativeControllerStoppedSchema,
  confirmOwnerGoneSchema,
  confirmRunStoppedSchema,
  reconstructWorkspaceSchema,
  recoverWorkspaceSchema,
  resolveIssueRecoveryActionSchema,
  resumeWorkspaceFinalizationSchema,
  retryWorkspaceExportSchema,
  taskRetrySchema,
} from "@paperclipai/shared";
import { validate } from "../../middleware/validate.js";
import { confirmNativeControllerStopped } from "../../services/native-runtime/native-controller-host-recovery.js";
import { retryNativeWorkspaceExport } from "../../services/native-runtime/native-workspace-export-retry.js";
import { resumeNativeWorkspaceAfterOwnerStop } from "../../services/native-runtime/native-workspace-owner-recovery.js";
import { reconstructNativeWorkspace } from "../../services/native-runtime/native-workspace-reconstruction.js";
import { confirmOwnerGone } from "../../services/recovery/owner-gone-attestation.js";
import { OWNABLE_KINDS } from "../../services/recovery/ownership-registry.js";
import { assertIssueMutationAllowed, commandScope, findBoardIssue, findPermittedIssue } from "./recovery-command.js";
import { readRecoveryActions } from "./recovery-read.js";
import { resolveRecoveryAction } from "./recovery-resolve.js";
import { retryTask } from "./recovery-retry.js";
import type { IssueRecoveryRouteDeps } from "./recovery-route-deps.js";
import { confirmRunStopped } from "./recovery-run-stop.js";

export function registerIssueRecoveryRoutes(router: Router, deps: IssueRecoveryRouteDeps) {
  router.get("/issues/:id/recovery-actions", (req, res) => readRecoveryActions(deps, req, res));

  router.post("/issues/:id/retry", validate(taskRetrySchema), (req, res) => retryTask(deps, req, res));

  router.post("/issues/:id/recovery-actions/recover-workspace", validate(recoverWorkspaceSchema), async (req, res) => {
    const issue = await findBoardIssue(deps, req, res);
    if (!issue) return;
    await assertIssueMutationAllowed(deps, req, issue);
    const { requestWorkspaceRecovery } = await import("../../services/workspace-recovery.js");
    res.status(202).json(await requestWorkspaceRecovery({ ...req.body, ...commandScope(deps, req, issue) }));
  });

  router.post("/issues/:id/recovery-actions/resume-workspace-finalization", validate(resumeWorkspaceFinalizationSchema), async (req, res) => {
    const issue = await findPermittedIssue(deps, req, res, "runtime:confirm_owner_stop");
    if (!issue) return;
    res.status(202).json(await resumeNativeWorkspaceAfterOwnerStop({ ...req.body, ...commandScope(deps, req, issue) }));
  });

  router.post("/issues/:id/recovery-actions/confirm-run-stopped", validate(confirmRunStoppedSchema),
    (req, res) => confirmRunStopped(deps, req, res));

  router.post("/issues/:id/recovery-actions/confirm-controller-stopped", validate(confirmNativeControllerStoppedSchema), async (req, res) => {
    const issue = await findPermittedIssue(deps, req, res, "runtime:confirm_owner_stop");
    if (!issue) return;
    res.status(202).json(await confirmNativeControllerStopped({ ...req.body, ...commandScope(deps, req, issue) }));
  });

  router.post("/issues/:id/recovery-actions/confirm-owner-gone", validate(confirmOwnerGoneSchema), async (req, res) => {
    const issue = await findPermittedIssue(deps, req, res, "runtime:confirm_owner_stop");
    if (!issue) return;
    res.status(202).json(await confirmOwnerGone({ ...req.body, ...commandScope(deps, req, issue), kinds: OWNABLE_KINDS }));
  });

  router.post("/issues/:id/recovery-actions/retry-workspace-export", validate(retryWorkspaceExportSchema), async (req, res) => {
    const issue = await findPermittedIssue(deps, req, res, "runtime:manage");
    if (!issue) return;
    const { actionId, runId, repairNote } = req.body;
    res.status(202).json(await retryNativeWorkspaceExport({ ...commandScope(deps, req, issue),
      actionId, runId, repairNote, environmentRuntime: deps.environmentRuntime }));
  });

  router.post("/issues/:id/recovery-actions/reconstruct-workspace", validate(reconstructWorkspaceSchema), async (req, res) => {
    const issue = await findPermittedIssue(deps, req, res, "runtime:manage");
    if (!issue) return;
    res.status(202).json(await reconstructNativeWorkspace({ ...commandScope(deps, req, issue), request: req.body }));
  });

  router.post("/issues/:id/recovery-actions/resolve", validate(resolveIssueRecoveryActionSchema),
    (req, res) => resolveRecoveryAction(deps, req, res));
}
