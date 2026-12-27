import type { Router } from "express";
import { validate } from "../../middleware/validate.js";
import { deleteComment } from "./comment-delete.js";
import { listComments, listRecentComments, readComment } from "./comment-read.js";
import type { IssueCommentRouteDeps } from "./comment-route-deps.js";
import {
  discardQueuedComment,
  editQueuedComment,
  reorderQueuedComments,
  steerQueuedComment,
} from "./queued-comment-change.js";
import {
  editQueuedCommentSchema,
  queuedCommentInterruptTargetSchema,
  queuedCommentMutationTargetSchema,
  queuedCommentSteeringTargetSchema,
  reorderQueuedCommentsSchema,
} from "./queued-comment-command.js";
import { interruptQueuedComments } from "./queued-comment-interrupt.js";
import { readQueuedComments } from "./queued-comment-read.js";

export function registerIssueCommentRoutes(router: Router, deps: IssueCommentRouteDeps) {
  router.get("/issues/:id/recent-comments", (req, res) => listRecentComments(deps, req, res));
  router.get("/issues/:id/comments", (req, res) => listComments(deps, req, res));
  router.get("/issues/:id/queued-comments", (req, res) => readQueuedComments(deps, req, res));
  router.patch("/issues/:id/queued-comments/:commentId", validate(editQueuedCommentSchema),
    (req, res) => editQueuedComment(deps, req, res));
  router.put("/issues/:id/queued-comments/order", validate(reorderQueuedCommentsSchema),
    (req, res) => reorderQueuedComments(deps, req, res));
  router.post("/issues/:id/queued-comments/interrupt", validate(queuedCommentInterruptTargetSchema),
    (req, res) => interruptQueuedComments(deps, req, res));
  router.post("/issues/:id/queued-comments/:commentId/steer", validate(queuedCommentSteeringTargetSchema),
    (req, res) => steerQueuedComment(deps, req, res));
  router.delete("/issues/:id/queued-comments/:commentId", validate(queuedCommentMutationTargetSchema),
    (req, res) => discardQueuedComment(deps, req, res));
  router.get("/issues/:id/comments/:commentId", (req, res) => readComment(deps, req, res));
  router.delete("/issues/:id/comments/:commentId", (req, res) => deleteComment(deps, req, res));
}
