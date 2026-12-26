import type { Request, Response, Router } from "express";
import {
  createDocumentAnnotationCommentSchema,
  createDocumentAnnotationThreadSchema,
  documentAnnotationCommentReactionSchema,
  issueDocumentKeySchema,
  updateDocumentAnnotationThreadSchema,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { validate } from "../../middleware/validate.js";
import { logActivity } from "../../services/index.js";
import { getAccessibleResource } from "../authz.js";
import { annotationActorInput, annotationReactionViewer, parseBooleanQuery } from "./document-request.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";
import type { IssueDocumentRouteDeps } from "./document-route-deps.js";

export function registerIssueDocumentAnnotationRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  const {
    db,
    svc,
    getIssueById,
    assertIssueReadAllowed,
    assertAgentIssueMutationAllowed,
    documentAnnotationsSvc,
    issueReferencesSvc,
    heartbeat,
  } = deps;

  router.get("/issues/:id/documents/:key/annotations", async (req, res) => {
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
    const status =
      req.query.status === "resolved" || req.query.status === "all"
        ? req.query.status
        : "open";
    const threads = await documentAnnotationsSvc.listThreadsForIssueDocument(
      issue.id,
      keyParsed.data,
      {
        status,
        includeComments: parseBooleanQuery(req.query.includeComments),
        viewer: annotationReactionViewer(req),
      },
    );
    res.json(threads);
  });

  router.post(
    "/issues/:id/documents/:key/annotations",
    validate(createDocumentAnnotationThreadSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (
        !(await assertAgentIssueMutationAllowed(req, res, issue, {
          allowVisibleIssueWrite: true,
        }))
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

      const { actor, annotationActor } = annotationActorInput(req);
      const referenceSummaryBefore =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const thread = await documentAnnotationsSvc.createThread(
        issue.id,
        keyParsed.data,
        req.body,
        annotationActor,
      );
      const firstComment = thread.comments[0];
      if (firstComment)
        await issueReferencesSvc.syncAnnotationComment(firstComment.id);
      const referenceSummaryAfter =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
        referenceSummaryBefore,
        referenceSummaryAfter,
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.document_annotation_thread_created",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: thread.documentKey,
          documentKey: thread.documentKey,
          documentId: thread.documentId,
          threadId: thread.id,
          commentId: firstComment?.id ?? null,
          revisionNumber: thread.currentRevisionNumber,
          quote: thread.selectedText.slice(0, 240),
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

      res.status(201).json(thread);
    },
  );

  router.get(
    "/issues/:id/documents/:key/annotations/:threadId",
    async (req, res) => {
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
      const thread = await documentAnnotationsSvc.getThreadForIssueDocument(
        issue.id,
        keyParsed.data,
        req.params.threadId as string,
        annotationReactionViewer(req),
      );
      if (!thread) {
        res.status(404).json({ error: "Annotation thread not found" });
        return;
      }
      res.json(thread);
    },
  );

  router.post(
    "/issues/:id/documents/:key/annotations/:threadId/comments",
    validate(createDocumentAnnotationCommentSchema),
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

      const { actor, annotationActor } = annotationActorInput(req);
      const referenceSummaryBefore =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const comment = await documentAnnotationsSvc.addComment(
        issue.id,
        keyParsed.data,
        req.params.threadId as string,
        req.body,
        annotationActor,
      );
      await issueReferencesSvc.syncAnnotationComment(comment.id);
      const referenceSummaryAfter =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);
      const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
        referenceSummaryBefore,
        referenceSummaryAfter,
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.document_annotation_comment_added",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: keyParsed.data,
          documentKey: keyParsed.data,
          threadId: comment.threadId,
          commentId: comment.id,
          bodySnippet: comment.body.slice(0, 120),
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

      res.status(201).json(comment);
    },
  );

  router.patch(
    "/issues/:id/documents/:key/annotations/:threadId",
    validate(updateDocumentAnnotationThreadSchema),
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
      const { actor, annotationActor } = annotationActorInput(req);
      const thread = await documentAnnotationsSvc.updateThread(
        issue.id,
        keyParsed.data,
        req.params.threadId as string,
        req.body,
        annotationActor,
      );
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action:
          thread.status === "resolved"
            ? "issue.document_annotation_thread_resolved"
            : "issue.document_annotation_thread_reopened",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: thread.documentKey,
          documentKey: thread.documentKey,
          documentId: thread.documentId,
          threadId: thread.id,
          status: thread.status,
        },
      });
      res.json(thread);
    },
  );

  async function setIssueAnnotationCommentReaction(
    req: Request,
    res: Response,
    present: boolean,
  ) {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      svc.getById(id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertAgentIssueMutationAllowed(req, res, issue))) return;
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
    const reactionParsed = documentAnnotationCommentReactionSchema.safeParse(
      req.params.reaction,
    );
    if (!reactionParsed.success) {
      res.status(400).json({
        error: "Invalid reaction",
        details: reactionParsed.error.issues,
      });
      return;
    }

    const { actor, annotationActor } = annotationActorInput(req);
    const result = await documentAnnotationsSvc.setCommentReaction({
      target: { kind: "issue", issueId: issue.id, key: keyParsed.data },
      threadId: req.params.threadId as string,
      commentId: req.params.commentId as string,
      reaction: reactionParsed.data,
      present,
      actor: annotationActor,
    });
    if (result.changed) {
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: present
          ? "issue.document_annotation_comment_reaction_added"
          : "issue.document_annotation_comment_reaction_removed",
        entityType: "issue",
        entityId: issue.id,
        details: {
          key: keyParsed.data,
          documentKey: keyParsed.data,
          documentId: result.thread.documentId,
          threadId: result.thread.id,
          commentId: result.comment.id,
          reaction: reactionParsed.data,
        },
      });
    }

    const questionWakeAgentId = result.questionWakeAgentId ?? issue.assigneeAgentId;
    const chatOwnerAllowed =
      !issue.conversationAgentId || issue.conversationUserId === actor.actorId;
    if (
      present &&
      result.firstAdd &&
      !result.questionWakeSuppressed &&
      reactionParsed.data === "question" &&
      actor.actorType === "user" &&
      questionWakeAgentId &&
      chatOwnerAllowed &&
      !isClosedIssueStatus(issue.status)
    ) {
      await heartbeat.wakeup(questionWakeAgentId, {
        source: "automation",
        triggerDetail: "system",
        reason: "issue_commented",
        payload: {
          issueId: issue.id,
          annotationCommentId: result.comment.id,
          annotationThreadId: result.thread.id,
          annotationReaction: "question",
          mutation: "annotation_reaction",
        },
        allowRunCoalescing: false,
        ...(result.questionWakeRequestId ? { executionWaitRequestId: result.questionWakeRequestId } : {}),
        requestedByActorType: actor.actorType,
        requestedByActorId: actor.actorId,
        contextSnapshot: {
          issueId: issue.id,
          taskId: issue.id,
          annotationCommentId: result.comment.id,
          annotationThreadId: result.thread.id,
          annotationReaction: "question",
          annotationReactionUserId: actor.actorId,
          source: "issue.document_annotation_reaction",
          wakeReason: "issue_commented",
        },
      }).catch((err: unknown) => {
        logger.warn(
          { err, issueId: issue.id, annotationCommentId: result.comment.id },
          "failed to wake assignee for an annotation question reaction",
        );
      });
    }

    res.json(result.comment);
  }

  router.put(
    "/issues/:id/documents/:key/annotations/:threadId/comments/:commentId/reactions/:reaction",
    async (req, res) => setIssueAnnotationCommentReaction(req, res, true),
  );

  router.delete(
    "/issues/:id/documents/:key/annotations/:threadId/comments/:commentId/reactions/:reaction",
    async (req, res) => setIssueAnnotationCommentReaction(req, res, false),
  );
}
