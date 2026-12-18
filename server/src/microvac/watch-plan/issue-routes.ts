import type { Request, Response, Router } from "express";
import { and, eq } from "drizzle-orm";
import { microvacWatchPlans, type Db } from "@paperclipai/db";
import { armWatchPlanRequestSchema, type GetWatchPlanResponse } from "@paperclipai/shared";
import { notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { getActorInfo } from "../../routes/authz.js";
import { logActivity } from "../../services/index.js";
import type { issueService } from "../../services/issues.js";
import { armWatchPlan } from "./arm.js";
import { activeWatchPlanPlugin } from "./port.js";
import { toWatchPlanView } from "./view.js";

type Issue = NonNullable<Awaited<ReturnType<ReturnType<typeof issueService>["getById"]>>>;
type IssueRouteContext = {
  getForRead: (req: Request, res: Response, id: string) => Promise<Issue | null | undefined>;
  getForMutation: (req: Request, res: Response, id: string) => Promise<Issue | null | undefined>;
  assertManageMonitor: (req: Request, issue: Issue) => Promise<void>;
};

export function registerWatchPlanIssueRoutes(router: Router, db: Db, context: IssueRouteContext): void {
  router.use("/issues/:id/watch-plan", (_req, _res, next) => {
    if (!activeWatchPlanPlugin()) return next(notFound("The watch plan plugin is not enabled"));
    next();
  });

  router.post("/issues/:id/watch-plan", validate(armWatchPlanRequestSchema), async (req, res) => {
    const issue = await context.getForMutation(req, res, req.params.id as string);
    if (!issue) return;
    if (issue.status !== "in_progress" && issue.status !== "in_review") {
      res.status(422).json({
        error: `Issue status is "${issue.status}". A watch plan can only be armed while the issue is in_progress or in_review.`,
      });
      return;
    }
    await context.assertManageMonitor(req, issue);
    const { planId } = await armWatchPlan(db, {
      companyId: issue.companyId,
      issueId: issue.id,
      checks: req.body.checks,
    });
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: issue.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: "watch_plan.armed",
      entityType: "issue",
      entityId: issue.id,
      details: {
        issueId: issue.id,
        planId,
        checkTypes: (req.body.checks as { type: string }[]).map((check) => check.type),
      },
    });
    res.json({ planId });
  });

  router.get("/issues/:id/watch-plan", async (req, res) => {
    const issue = await context.getForRead(req, res, req.params.id as string);
    if (!issue) return;
    const [row] = await db.select().from(microvacWatchPlans)
      .where(and(eq(microvacWatchPlans.issueId, issue.id), eq(microvacWatchPlans.companyId, issue.companyId)))
      .limit(1);
    const plan: GetWatchPlanResponse["plan"] = row ? toWatchPlanView(row, issue.monitorNextCheckAt ?? null) : null;
    res.json({ plan } satisfies GetWatchPlanResponse);
  });
}
