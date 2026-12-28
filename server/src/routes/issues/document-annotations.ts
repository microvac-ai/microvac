import type { Request, Response, Router } from "express";
import {
  createDocumentAnnotationCommentSchema,
  createDocumentAnnotationThreadSchema,
  documentAnnotationCommentReactionSchema,
  updateDocumentAnnotationThreadSchema,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { validate } from "../../middleware/validate.js";
import { annotationQuestionWakeAgent } from "./annotation-question-wake.js";
import { issueDocumentAccess } from "./document-access.js";
import { issueDocumentEffects } from "./document-effects.js";
import { annotationActorInput, annotationReactionViewer, parseBooleanQuery } from "./document-request.js";
import type { IssueDocumentRouteDeps, IssueRow } from "./document-route-deps.js";

export function registerIssueDocumentAnnotationRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  registerReadRoutes(router, deps);
  router.post(
    "/issues/:id/documents/:key/annotations",
    validate(createDocumentAnnotationThreadSchema),
    createThread(deps),
  );
  router.post(
    "/issues/:id/documents/:key/annotations/:threadId/comments",
    validate(createDocumentAnnotationCommentSchema),
    addComment(deps),
  );
  router.patch(
    "/issues/:id/documents/:key/annotations/:threadId",
    validate(updateDocumentAnnotationThreadSchema),
    updateThread(deps),
  );
  router.put(
    "/issues/:id/documents/:key/annotations/:threadId/comments/:commentId/reactions/:reaction",
    setCommentReaction(deps, true),
  );
  router.delete(
    "/issues/:id/documents/:key/annotations/:threadId/comments/:commentId/reactions/:reaction",
    setCommentReaction(deps, false),
  );
}

function registerReadRoutes(router: Router, deps: IssueDocumentRouteDeps) {
  const { documentAnnotationsSvc } = deps;
  const access = issueDocumentAccess(deps);

  router.get("/issues/:id/documents/:key/annotations", async (req, res) => {
    const target = await access.readableDocument(req, res);
    if (!target) return;
    const status = req.query.status === "resolved" || req.query.status === "all" ? req.query.status : "open";
    res.json(
      await documentAnnotationsSvc.listThreadsForIssueDocument(target.issue.id, target.key, {
        status,
        includeComments: parseBooleanQuery(req.query.includeComments),
        viewer: annotationReactionViewer(req),
      }),
    );
  });

  router.get("/issues/:id/documents/:key/annotations/:threadId", async (req, res) => {
    const target = await access.readableDocument(req, res);
    if (!target) return;
    const thread = await documentAnnotationsSvc.getThreadForIssueDocument(
      target.issue.id,
      target.key,
      req.params.threadId as string,
      annotationReactionViewer(req),
    );
    if (!thread) {
      res.status(404).json({ error: "Annotation thread not found" });
      return;
    }
    res.json(thread);
  });
}

function createThread(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.annotatableDocument(req, res, { allowVisibleIssueWrite: true });
    if (!target) return;
    const { issue, key } = target;
    const { actor, annotationActor } = annotationActorInput(req);
    const referenceChanges = await effects.trackReferences(issue.id);
    const thread = await deps.documentAnnotationsSvc.createThread(issue.id, key, req.body, annotationActor);
    const firstComment = thread.comments[0];
    if (firstComment) await deps.issueReferencesSvc.syncAnnotationComment(firstComment.id);
    await effects.logIssueActivity(issue, actor, "issue.document_annotation_thread_created", {
      key: thread.documentKey,
      documentKey: thread.documentKey,
      documentId: thread.documentId,
      threadId: thread.id,
      commentId: firstComment?.id ?? null,
      revisionNumber: thread.currentRevisionNumber,
      quote: thread.selectedText.slice(0, 240),
      ...(await referenceChanges()),
    });
    res.status(201).json(thread);
  };
}

function addComment(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.annotatableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const { actor, annotationActor } = annotationActorInput(req);
    const referenceChanges = await effects.trackReferences(issue.id);
    const comment = await deps.documentAnnotationsSvc.addComment(
      issue.id,
      key,
      req.params.threadId as string,
      req.body,
      annotationActor,
    );
    await deps.issueReferencesSvc.syncAnnotationComment(comment.id);
    await effects.logIssueActivity(issue, actor, "issue.document_annotation_comment_added", {
      key,
      documentKey: key,
      threadId: comment.threadId,
      commentId: comment.id,
      bodySnippet: comment.body.slice(0, 120),
      ...(await referenceChanges()),
    });
    res.status(201).json(comment);
  };
}

function updateThread(deps: IssueDocumentRouteDeps) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.annotatableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const { actor, annotationActor } = annotationActorInput(req);
    const thread = await deps.documentAnnotationsSvc.updateThread(
      issue.id,
      key,
      req.params.threadId as string,
      req.body,
      annotationActor,
    );
    const action =
      thread.status === "resolved"
        ? "issue.document_annotation_thread_resolved"
        : "issue.document_annotation_thread_reopened";
    await effects.logIssueActivity(issue, actor, action, {
      key: thread.documentKey,
      documentKey: thread.documentKey,
      documentId: thread.documentId,
      threadId: thread.id,
      status: thread.status,
    });
    res.json(thread);
  };
}

function setCommentReaction(deps: IssueDocumentRouteDeps, present: boolean) {
  const access = issueDocumentAccess(deps);
  const effects = issueDocumentEffects(deps);

  return async (req: Request, res: Response) => {
    const target = await access.annotatableDocument(req, res);
    if (!target) return;
    const { issue, key } = target;
    const parsed = documentAnnotationCommentReactionSchema.safeParse(req.params.reaction);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid reaction", details: parsed.error.issues });
      return;
    }
    const reaction = parsed.data;
    const { actor, annotationActor } = annotationActorInput(req);
    const result = await deps.documentAnnotationsSvc.setCommentReaction({
      target: { kind: "issue", issueId: issue.id, key },
      threadId: req.params.threadId as string,
      commentId: req.params.commentId as string,
      reaction,
      present,
      actor: annotationActor,
    });
    if (result.changed) {
      const action = present
        ? "issue.document_annotation_comment_reaction_added"
        : "issue.document_annotation_comment_reaction_removed";
      await effects.logIssueActivity(issue, actor, action, {
        key,
        documentKey: key,
        documentId: result.thread.documentId,
        threadId: result.thread.id,
        commentId: result.comment.id,
        reaction,
      });
    }
    const agentId = annotationQuestionWakeAgent({ issue, actor, reaction, present, result });
    if (agentId) await wakeForAnnotationQuestion(deps, { agentId, issue, actor, result });
    res.json(result.comment);
  };
}

/** A failed wake is logged and does not fail the reaction, which is already saved. */
async function wakeForAnnotationQuestion(
  deps: IssueDocumentRouteDeps,
  input: {
    agentId: string;
    issue: IssueRow;
    actor: ReturnType<typeof annotationActorInput>["actor"];
    result: Awaited<ReturnType<IssueDocumentRouteDeps["documentAnnotationsSvc"]["setCommentReaction"]>>;
  },
) {
  const { issue, actor, result } = input;
  const annotation = {
    annotationCommentId: result.comment.id,
    annotationThreadId: result.thread.id,
    annotationReaction: "question",
  };
  await deps.heartbeat
    .wakeup(input.agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: { issueId: issue.id, ...annotation, mutation: "annotation_reaction" },
      allowRunCoalescing: false,
      ...(result.questionWakeRequestId ? { executionWaitRequestId: result.questionWakeRequestId } : {}),
      requestedByActorType: actor.actorType,
      requestedByActorId: actor.actorId,
      contextSnapshot: {
        issueId: issue.id,
        taskId: issue.id,
        ...annotation,
        annotationReactionUserId: actor.actorId,
        source: "issue.document_annotation_reaction",
        wakeReason: "issue_commented",
      },
    })
    .catch((err: unknown) => {
      logger.warn(
        { err, issueId: issue.id, annotationCommentId: result.comment.id },
        "failed to wake assignee for an annotation question reaction",
      );
    });
}
