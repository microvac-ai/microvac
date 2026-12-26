import type { Router } from "express";
import { z } from "zod";
import { issueDocumentKeySchema, restoreIssueDocumentRevisionSchema, upsertIssueDocumentSchema } from "@paperclipai/shared";
import { badRequest, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { issueThreadInteractionService, logActivity } from "../../services/index.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { annotationReactionViewer, shouldIncludeDocumentAnnotationComments, shouldIncludeDocumentAnnotations } from "./document-request.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";
import type { IssueDocumentRouteDeps } from "./document-route-deps.js";

export function registerIssueDocumentRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  const {
    db,
    svc,
    getIssueById,
    assertIssueReadAllowed,
    assertAgentIssueMutationAllowed,
    assertDeliverableMutationAllowedByRunContext,
    sourceTrustForActorWrite,
    recordAgentChildTaskRead,
    documentsSvc,
    documentAnnotationsSvc,
    issueReferencesSvc,
    externalObjectsSvc,
    logExpiredRequestConfirmations,
    queueExpiredInteractionReviewPathRecovery,
    revalidateActiveSourceRecoveryAfterCommittedWrite,
  } = deps;

  router.get("/issues/:id/documents", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const docs = await documentsSvc.listIssueDocuments(issue.id, {
      includeSystem: req.query.includeSystem === "true",
    });
    await recordAgentChildTaskRead(db, req, issue);
    res.json(docs);
  });

  router.get("/issues/:id/documents/:key", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const keyParsed = issueDocumentKeySchema.safeParse(
      String(req.params.key ?? "")
        .trim()
        .toLowerCase(),
    );
    if (!keyParsed.success) {
      res.status(400).json({
        error: "Invalid document key",
        details: keyParsed.error.issues,
      });
      return;
    }
    const doc = await documentsSvc.getIssueDocumentByKey(
      issue.id,
      keyParsed.data,
    );
    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    await recordAgentChildTaskRead(db, req, issue);
    if (!shouldIncludeDocumentAnnotations(req)) {
      res.json(doc);
      return;
    }
    const annotations =
      await documentAnnotationsSvc.listThreadsForIssueDocument(
        issue.id,
        keyParsed.data,
        {
          status: "open",
          includeComments: shouldIncludeDocumentAnnotationComments(req),
          viewer: annotationReactionViewer(req),
        },
      );
    res.json({ ...doc, annotations });
  });

  router.put(
    "/issues/:id/documents/:key",
    validate(upsertIssueDocumentSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (!(await assertAgentIssueMutationAllowed(req, res, issue))) return;
      if (
        !(await assertDeliverableMutationAllowedByRunContext(req, res, issue))
      )
        return;
      const keyParsed = issueDocumentKeySchema.safeParse(
        String(req.params.key ?? "")
          .trim()
          .toLowerCase(),
      );
      if (!keyParsed.success) {
        res.status(400).json({
          error: "Invalid document key",
          details: keyParsed.error.issues,
        });
        return;
      }

      const actor = getActorInfo(req);
      const sourceTrust = await sourceTrustForActorWrite(issue, actor);
      const referenceSummaryBefore =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const result = await documentsSvc.upsertIssueDocument({
        issueId: issue.id,
        key: keyParsed.data,
        title: req.body.title ?? null,
        format: req.body.format,
        body: req.body.body,
        changeSummary: req.body.changeSummary ?? null,
        baseRevisionId: req.body.baseRevisionId ?? null,
        createdByAgentId: actor.agentId ?? null,
        createdByUserId: actor.actorType === "user" ? actor.actorId : null,
        createdByRunId: actor.runId ?? null,
        sourceTrust,
        lockedDocumentStrategy:
          req.actor.type === "agent" ? "create_new_document" : "conflict",
      });
      const doc = result.document;
      const redirectedFromLockedDocument =
        "redirectedFromLockedDocument" in result
          ? result.redirectedFromLockedDocument
          : null;
      await issueReferencesSvc.syncDocument(doc.id);
      await externalObjectsSvc.syncDocumentSafely(doc.id);
      const referenceSummaryAfter =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
        referenceSummaryBefore,
        referenceSummaryAfter,
      );
      const remappedAnnotations = result.created
        ? []
        : await documentAnnotationsSvc.remapOpenThreadsForDocument({
            issueId: issue.id,
            key: doc.key,
            documentId: doc.id,
            nextRevisionId: doc.latestRevisionId,
            nextRevisionNumber: doc.latestRevisionNumber,
            nextBody: doc.body,
          });

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: result.created
          ? "issue.document_created"
          : "issue.document_updated",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: doc.key,
          documentId: doc.id,
          title: doc.title,
          format: doc.format,
          revisionNumber: doc.latestRevisionNumber,
          redirectedFromLockedDocument,
          ...summarizeIssueReferenceActivityDetails({
            addedReferencedIssues: referenceDiff.addedReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
            removedReferencedIssues: referenceDiff.removedReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
            currentReferencedIssues: referenceDiff.currentReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
          }),
        },
      });

      for (const remap of remappedAnnotations) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.document_annotation_remapped",
          entityType: "issue",
          entityId: issue.id,
          details: {
            key: doc.key,
            documentId: doc.id,
            threadId: remap.thread.id,
            revisionNumber: doc.latestRevisionNumber,
            anchorState: remap.thread.anchorState,
            anchorConfidence: remap.thread.anchorConfidence,
            snapshotId: remap.snapshot.id,
          },
        });
      }

      if (!result.created) {
        const expiredInteractions = await issueThreadInteractionService(
          db,
        ).expireStaleRequestConfirmationsForIssueDocument(
          issue,
          {
            id: doc.id,
            key: doc.key,
            latestRevisionId: doc.latestRevisionId,
            latestRevisionNumber: doc.latestRevisionNumber,
          },
          {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          },
        );
        await logExpiredRequestConfirmations({
          issue,
          interactions: expiredInteractions,
          actor,
          source: "issue.document_updated",
        });
        await queueExpiredInteractionReviewPathRecovery({
          issue,
          interactions: expiredInteractions,
          actor,
          source: "issue.document_updated",
        });
      }

      await revalidateActiveSourceRecoveryAfterCommittedWrite({
        issue,
        trigger: "document",
        actor,
        documentChanged: true,
      });

      res.status(result.created ? 201 : 200).json(doc);
    },
  );

  router.post("/issues/:id/documents/:key/lock", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      svc.getById(id),
      "Issue not found",
    );
    if (!issue) return;
    if (req.actor.type !== "board") {
      res.status(403).json({ error: "Board authentication required" });
      return;
    }
    const keyParsed = issueDocumentKeySchema.safeParse(
      String(req.params.key ?? "")
        .trim()
        .toLowerCase(),
    );
    if (!keyParsed.success) {
      res.status(400).json({
        error: "Invalid document key",
        details: keyParsed.error.issues,
      });
      return;
    }

    const actor = getActorInfo(req);
    const result = await documentsSvc.lockIssueDocument({
      issueId: issue.id,
      key: keyParsed.data,
      lockedByAgentId: actor.agentId ?? null,
      lockedByUserId: actor.actorType === "user" ? actor.actorId : null,
    });

    if (result.changed) {
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.document_locked",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: result.document.key,
          documentId: result.document.id,
          title: result.document.title,
          lockedAt: result.document.lockedAt,
        },
      });
    }

    res.json(result.document);
  });

  router.post("/issues/:id/documents/:key/unlock", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      svc.getById(id),
      "Issue not found",
    );
    if (!issue) return;
    if (req.actor.type !== "board") {
      res.status(403).json({ error: "Board authentication required" });
      return;
    }
    const keyParsed = issueDocumentKeySchema.safeParse(
      String(req.params.key ?? "")
        .trim()
        .toLowerCase(),
    );
    if (!keyParsed.success) {
      res.status(400).json({
        error: "Invalid document key",
        details: keyParsed.error.issues,
      });
      return;
    }

    const actor = getActorInfo(req);
    const result = await documentsSvc.unlockIssueDocument(
      issue.id,
      keyParsed.data,
    );

    if (result.changed) {
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.document_unlocked",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: result.document.key,
          documentId: result.document.id,
          title: result.document.title,
        },
      });
    }

    res.json(result.document);
  });

  router.get("/issues/:id/documents/:key/revisions/:revisionId", async (req, res) => {
    const issue = await getAccessibleResource(req, res, getIssueById(req, req.params.id as string), "Issue not found");
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const key = issueDocumentKeySchema.safeParse(String(req.params.key ?? "").trim().toLowerCase());
    const revisionId = z.string().uuid().safeParse(req.params.revisionId);
    if (!key.success || !revisionId.success) throw badRequest("Invalid document revision reference");
    const revision = await documentsSvc.getIssueDocumentRevision(issue.id, key.data, revisionId.data);
    if (!revision) throw notFound("Document revision not found");
    res.json(revision);
  });

  router.get("/issues/:id/documents/:key/revisions", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const keyParsed = issueDocumentKeySchema.safeParse(
      String(req.params.key ?? "")
        .trim()
        .toLowerCase(),
    );
    if (!keyParsed.success) {
      res.status(400).json({
        error: "Invalid document key",
        details: keyParsed.error.issues,
      });
      return;
    }
    const revisions = await documentsSvc.listIssueDocumentRevisions(
      issue.id,
      keyParsed.data,
    );
    res.json(revisions);
  });

  router.post(
    "/issues/:id/documents/:key/revisions/:revisionId/restore",
    validate(restoreIssueDocumentRevisionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const revisionId = req.params.revisionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (!(await assertAgentIssueMutationAllowed(req, res, issue))) return;
      if (
        !(await assertDeliverableMutationAllowedByRunContext(req, res, issue))
      )
        return;
      const keyParsed = issueDocumentKeySchema.safeParse(
        String(req.params.key ?? "")
          .trim()
          .toLowerCase(),
      );
      if (!keyParsed.success) {
        res.status(400).json({
          error: "Invalid document key",
          details: keyParsed.error.issues,
        });
        return;
      }

      const actor = getActorInfo(req);
      const referenceSummaryBefore =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const result = await documentsSvc.restoreIssueDocumentRevision({
        issueId: issue.id,
        key: keyParsed.data,
        revisionId,
        createdByAgentId: actor.agentId ?? null,
        createdByUserId: actor.actorType === "user" ? actor.actorId : null,
      });
      await issueReferencesSvc.syncDocument(result.document.id);
      const referenceSummaryAfter =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      await externalObjectsSvc.syncDocumentSafely(result.document.id);
      const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
        referenceSummaryBefore,
        referenceSummaryAfter,
      );
      const remappedAnnotations =
        await documentAnnotationsSvc.remapOpenThreadsForDocument({
          issueId: issue.id,
          key: result.document.key,
          documentId: result.document.id,
          nextRevisionId: result.document.latestRevisionId,
          nextRevisionNumber: result.document.latestRevisionNumber,
          nextBody: result.document.body,
        });

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.document_restored",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: result.document.key,
          documentId: result.document.id,
          title: result.document.title,
          format: result.document.format,
          revisionNumber: result.document.latestRevisionNumber,
          restoredFromRevisionId: result.restoredFromRevisionId,
          restoredFromRevisionNumber: result.restoredFromRevisionNumber,
          ...summarizeIssueReferenceActivityDetails({
            addedReferencedIssues: referenceDiff.addedReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
            removedReferencedIssues: referenceDiff.removedReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
            currentReferencedIssues: referenceDiff.currentReferencedIssues.map(
              summarizeIssueRelationForActivity,
            ),
          }),
        },
      });

      for (const remap of remappedAnnotations) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.document_annotation_remapped",
          entityType: "issue",
          entityId: issue.id,
          details: {
            key: result.document.key,
            documentId: result.document.id,
            threadId: remap.thread.id,
            revisionNumber: result.document.latestRevisionNumber,
            anchorState: remap.thread.anchorState,
            anchorConfidence: remap.thread.anchorConfidence,
            snapshotId: remap.snapshot.id,
          },
        });
      }

      const expiredInteractions = await issueThreadInteractionService(
        db,
      ).expireStaleRequestConfirmationsForIssueDocument(
        issue,
        {
          id: result.document.id,
          key: result.document.key,
          latestRevisionId: result.document.latestRevisionId,
          latestRevisionNumber: result.document.latestRevisionNumber,
        },
        {
          agentId: actor.agentId,
          userId: actor.actorType === "user" ? actor.actorId : null,
        },
      );
      await logExpiredRequestConfirmations({
        issue,
        interactions: expiredInteractions,
        actor,
        source: "issue.document_restored",
      });
      await queueExpiredInteractionReviewPathRecovery({
        issue,
        interactions: expiredInteractions,
        actor,
        source: "issue.document_restored",
      });

      await revalidateActiveSourceRecoveryAfterCommittedWrite({
        issue,
        trigger: "document",
        actor,
        documentChanged: true,
      });

      res.json(result.document);
    },
  );

  router.delete("/issues/:id/documents/:key", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      svc.getById(id),
      "Issue not found",
    );
    if (!issue) return;
    if (req.actor.type !== "board") {
      res.status(403).json({ error: "Board authentication required" });
      return;
    }
    const keyParsed = issueDocumentKeySchema.safeParse(
      String(req.params.key ?? "")
        .trim()
        .toLowerCase(),
    );
    if (!keyParsed.success) {
      res.status(400).json({
        error: "Invalid document key",
        details: keyParsed.error.issues,
      });
      return;
    }
    const referenceSummaryBefore =
      await issueReferencesSvc.listIssueReferenceSummary(issue.id);
    const removed = await documentsSvc.deleteIssueDocument(
      issue.id,
      keyParsed.data,
    );
    if (!removed) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    await issueReferencesSvc.deleteDocumentSource(removed.id);
    const referenceSummaryAfter =
      await issueReferencesSvc.listIssueReferenceSummary(issue.id);
    if (removed) await externalObjectsSvc.syncDocumentSafely(removed.id);
    const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
      referenceSummaryBefore,
      referenceSummaryAfter,
    );
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: issue.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: "issue.document_deleted",
      entityType: "issue",
      entityId: issue.id,
      details: {
        key: removed.key,
        documentId: removed.id,
        title: removed.title,
        ...summarizeIssueReferenceActivityDetails({
          addedReferencedIssues: referenceDiff.addedReferencedIssues.map(
            summarizeIssueRelationForActivity,
          ),
          removedReferencedIssues: referenceDiff.removedReferencedIssues.map(
            summarizeIssueRelationForActivity,
          ),
          currentReferencedIssues: referenceDiff.currentReferencedIssues.map(
            summarizeIssueRelationForActivity,
          ),
        }),
      },
    });
    const expiredInteractions = await issueThreadInteractionService(
      db,
    ).expireStaleRequestConfirmationsForIssueDocument(
      issue,
      {
        id: removed.id,
        key: removed.key,
        latestRevisionId: null,
        latestRevisionNumber: null,
      },
      {
        agentId: actor.agentId,
        userId: actor.actorType === "user" ? actor.actorId : null,
      },
    );
    await logExpiredRequestConfirmations({
      issue,
      interactions: expiredInteractions,
      actor,
      source: "issue.document_deleted",
    });
    await queueExpiredInteractionReviewPathRecovery({
      issue,
      interactions: expiredInteractions,
      actor,
      source: "issue.document_deleted",
    });
    await revalidateActiveSourceRecoveryAfterCommittedWrite({
      issue,
      trigger: "document",
      actor,
      documentChanged: true,
    });
    res.json({ ok: true });
  });
}
