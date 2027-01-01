import { updateIssueSchema } from "@paperclipai/shared";
import type { RequestHandler, Router } from "express";
import { z } from "zod";
import { unprocessable } from "../../errors.js";
import { validateIssueMutationBody } from "../../middleware/validate.js";
import { admitIssueUpdate } from "./issue-update-admission.js";
import { commitIssueUpdate } from "./issue-update-commit.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { finishIssueUpdate } from "./issue-update-finish.js";
import { planIssueUpdate } from "./issue-update-plan.js";
import { hasOtherFields, openIssueUpdate } from "./issue-update-request.js";

const updateIssueRouteSchema = updateIssueSchema.extend({
  interrupt: z.boolean().optional(),
});

/** Runs before the schema, so that an unknown field gets this refusal. */
const assertPromotionIsStatusOnly: RequestHandler = (req, _res, next) => {
  const { body } = req;
  const isPromotion = body?.expectedStatusVersion !== undefined;
  if (isPromotion && (body.status !== "todo" || hasOtherFields(body, ["status", "expectedStatusVersion"]))) {
    throw unprocessable("expectedStatusVersion requires a status-only backlog-to-todo promotion");
  }
  next();
};

/** Each step returns null when it already answered the request. */
export function registerUpdateIssueRoute(router: Router, deps: UpdateIssueRouteDeps) {
  router.patch(
    "/issues/:id",
    assertPromotionIsStatusOnly,
    validateIssueMutationBody(updateIssueRouteSchema),
    async (req, res) => {
      const update = await openIssueUpdate(deps, req, res);
      const admitted = update && (await admitIssueUpdate(deps, update));
      const plan = admitted && (await planIssueUpdate(deps, admitted));
      const saved = plan && (await commitIssueUpdate(deps, plan));
      if (saved) await finishIssueUpdate(deps, plan, saved);
    },
  );
}
