import type { Db } from "@paperclipai/db";
import { logActivity } from "../../services/index.js";
import type { getActorInfo } from "../authz.js";

export type RouteActor = ReturnType<typeof getActorInfo>;

export async function logIssueActivity(
  db: Db,
  issue: { id: string; companyId: string },
  actor: RouteActor,
  action: string,
  details: Record<string, unknown>,
) {
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action,
    entityType: "issue",
    entityId: issue.id,
    details,
  });
}
