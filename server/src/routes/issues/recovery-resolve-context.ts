import type { Request } from "express";
import type { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { resolveIssueRecoveryActionSchema } from "@paperclipai/shared";
import type { RouteActor } from "./issue-activity.js";
import type { IssueRecoveryRouteDeps, LockedIssue } from "./recovery-route-deps.js";

export type RecoveryTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The state that each step of one recovery resolution shares, inside its transaction. */
export type RecoveryResolveContext = {
  deps: IssueRecoveryRouteDeps;
  req: Request;
  tx: RecoveryTx;
  body: z.infer<typeof resolveIssueRecoveryActionSchema>;
  actor: RouteActor;
  /** The source issue, locked until the transaction ends. */
  lockedIssue: LockedIssue;
};
