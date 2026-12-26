import type { Request, Response, Router } from "express";
import { z } from "zod";
import { restoreIssueDocumentRevisionSchema, upsertIssueDocumentSchema } from "@paperclipai/shared";
import { badRequest, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { getActorInfo } from "../authz.js";
import { issueDocumentAccess, parseDocumentKey } from "./document-access.js";
import { issueDocumentEffects } from "./document-effects.js";
import {
  annotationReactionViewer,
  shouldIncludeDocumentAnnotationComments,
  shouldIncludeDocumentAnnotations,
} from "./document-request.js";
import type { IssueDocumentRouteDeps } from "./document-route-deps.js";

export function registerIssueDocumentRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  registerReadRoutes(router, deps);
  registerLockRoutes(router, deps);
  router.put("/issues/:id/documents/:key", validate(upsertIssueDocumentSchema), upsertDocument(deps));
  router.post(
    "/issues/:id/documents/:key/revisions/:revisionId/restore",
    validate(restoreIssueDocumentRevisionSchema),
    restoreRevision(deps),
  );
  router.delete("/issues/:id/documents/:key", deleteDocument(deps));
}

function registerReadRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  const { db, documentsSvc, documentAnnotationsSvc, recordAgentChildTaskRead } = deps;
  const access = issueDocumentAccess(deps);

  router.get("/issues/:id/documents", async (req, res) => {
    const issue = await access.readableIssue(req, res);
    if (!issue) return;
    const docs = await documentsSvc.listIssueDocuments(issue.id, {
      includeSystem: req.query.includeSystem === "true",
    });
    await recordAgentChildTaskRead(db, req, issue);
    res.json(docs);
  });

  router.get("/issues/:id/documents/:key", async (req, res) => {
    const target = await access.readableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const doc = await documentsSvc.getIssueDocumentByKey(issue.id, key);
    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    await recordAgentChildTaskRead(db, req, issue);
    if (!shouldIncludeDocumentAnnotations(req)) {
      res.json(doc);
      return;
    }
    const annotations = await documentAnnotationsSvc.listThreadsForIssueDocument(issue.id, key, {
      status: "open",
      includeComments: shouldIncludeDocumentAnnotationComments(req),
      viewer: annotationReactionViewer(req),
    });
    res.json({ ...doc, annotations });
  });

  router.get("/issues/:id/documents/:key/revisions/:revisionId", async (req, res) => {
    const issue = await access.readableIssue(req, res);
    if (!issue) return;
    const key = parseDocumentKey(req);
    const revisionId = z.string().uuid().safeParse(req.params.revisionId);
    if (!key.success || !revisionId.success) throw badRequest("Invalid document revision reference");
    const revision = await documentsSvc.getIssueDocumentRevision(issue.id, key.data, revisionId.data);
    if (!revision) throw notFound("Document revision not found");
    res.json(revision);
  });

  router.get("/issues/:id/documents/:key/revisions", async (req, res) => {
    const target = await access.readableDocument(req, res);
    if (!target) return;
    res.json(await documentsSvc.listIssueDocumentRevisions(target.issue.id, target.key));
  });
}

function registerLockRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  const { documentsSvc } = deps;
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  router.post("/issues/:id/documents/:key/lock", async (req, res) => {
    const target = await access.boardDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const actor = getActorInfo(req);
    const { changed, document } = await documentsSvc.lockIssueDocument({
      issueId: issue.id,
      key,
      lockedByAgentId: actor.agentId ?? null,
      lockedByUserId: actor.actorType === "user" ? actor.actorId : null,
    });
    if (changed) {
      await effects.logIssueActivity(issue, actor, "issue.document_locked", {
        key: document.key,
        documentId: document.id,
        title: document.title,
        lockedAt: document.lockedAt,
      });
    }
    res.json(document);
  });

  router.post("/issues/:id/documents/:key/unlock", async (req, res) => {
    const target = await access.boardDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const actor = getActorInfo(req);
    const { changed, document } = await documentsSvc.unlockIssueDocument(issue.id, key);
    if (changed) {
      await effects.logIssueActivity(issue, actor, "issue.document_unlocked", {
        key: document.key,
        documentId: document.id,
        title: document.title,
      });
    }
    res.json(document);
  });
}

function upsertDocument(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.writableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const actor = getActorInfo(req);
    const sourceTrust = await deps.sourceTrustForActorWrite(issue, actor);
    const referenceChanges = await effects.trackReferences(issue.id);
    const result = await deps.documentsSvc.upsertIssueDocument({
      issueId: issue.id,
      key,
      title: req.body.title ?? null,
      format: req.body.format,
      body: req.body.body,
      changeSummary: req.body.changeSummary ?? null,
      baseRevisionId: req.body.baseRevisionId ?? null,
      createdByAgentId: actor.agentId ?? null,
      createdByUserId: actor.actorType === "user" ? actor.actorId : null,
      createdByRunId: actor.runId ?? null,
      sourceTrust,
      lockedDocumentStrategy: req.actor.type === "agent" ? "create_new_document" : "conflict",
    });
    const { created, document } = result;
    await deps.issueReferencesSvc.syncDocument(document.id);
    await deps.externalObjectsSvc.syncDocumentSafely(document.id);
    const referenceDetails = await referenceChanges();
    const remapped = created ? [] : await effects.remapAnnotations(issue, document);

    await effects.logIssueActivity(issue, actor, created ? "issue.document_created" : "issue.document_updated", {
      key: document.key,
      documentId: document.id,
      title: document.title,
      format: document.format,
      revisionNumber: document.latestRevisionNumber,
      redirectedFromLockedDocument:
        "redirectedFromLockedDocument" in result ? result.redirectedFromLockedDocument : null,
      ...referenceDetails,
    });
    await effects.logRemappedAnnotations(issue, actor, document, remapped);
    if (!created) await effects.expireStaleConfirmations(issue, actor, "issue.document_updated", document);
    await effects.revalidateRecovery(issue, actor);

    res.status(created ? 201 : 200).json(document);
  };
}

function restoreRevision(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.writableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const actor = getActorInfo(req);
    const referenceChanges = await effects.trackReferences(issue.id);
    const { document, restoredFromRevisionId, restoredFromRevisionNumber } =
      await deps.documentsSvc.restoreIssueDocumentRevision({
        issueId: issue.id,
        key,
        revisionId: req.params.revisionId as string,
        createdByAgentId: actor.agentId ?? null,
        createdByUserId: actor.actorType === "user" ? actor.actorId : null,
      });
    await deps.issueReferencesSvc.syncDocument(document.id);
    const referenceDetails = await referenceChanges();
    await deps.externalObjectsSvc.syncDocumentSafely(document.id);
    const remapped = await effects.remapAnnotations(issue, document);

    await effects.logIssueActivity(issue, actor, "issue.document_restored", {
      key: document.key,
      documentId: document.id,
      title: document.title,
      format: document.format,
      revisionNumber: document.latestRevisionNumber,
      restoredFromRevisionId,
      restoredFromRevisionNumber,
      ...referenceDetails,
    });
    await effects.logRemappedAnnotations(issue, actor, document, remapped);
    await effects.expireStaleConfirmations(issue, actor, "issue.document_restored", document);
    await effects.revalidateRecovery(issue, actor);

    res.json(document);
  };
}

function deleteDocument(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.boardDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const referenceChanges = await effects.trackReferences(issue.id);
    const removed = await deps.documentsSvc.deleteIssueDocument(issue.id, key);
    if (!removed) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    await deps.issueReferencesSvc.deleteDocumentSource(removed.id);
    const referenceDetails = await referenceChanges();
    await deps.externalObjectsSvc.syncDocumentSafely(removed.id);

    const actor = getActorInfo(req);
    await effects.logIssueActivity(issue, actor, "issue.document_deleted", {
      key: removed.key,
      documentId: removed.id,
      title: removed.title,
      ...referenceDetails,
    });
    await effects.expireStaleConfirmations(issue, actor, "issue.document_deleted", {
      id: removed.id,
      key: removed.key,
      latestRevisionId: null,
      latestRevisionNumber: null,
    });
    await effects.revalidateRecovery(issue, actor);

    res.json({ ok: true });
  };
}
