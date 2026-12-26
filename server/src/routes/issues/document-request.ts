import type { Request } from "express";
import { getActorInfo } from "../authz.js";

export function parseBooleanQuery(value: unknown) {
  return value === true || value === "true" || value === "1";
}

export function shouldIncludeDocumentAnnotations(req: Request) {
  if (
    req.query.includeAnnotations === "false" ||
    req.query.includeAnnotations === "0"
  )
    return false;
  return (
    req.actor.type === "agent" ||
    parseBooleanQuery(req.query.includeAnnotations)
  );
}

export function shouldIncludeDocumentAnnotationComments(req: Request) {
  return parseBooleanQuery(req.query.includeAnnotationComments);
}

export function annotationActorInput(req: Request) {
  const actor = getActorInfo(req);
  return {
    actor,
    annotationActor: {
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      userId: actor.actorType === "user" ? actor.actorId : null,
      runId: actor.runId,
    },
  };
}

export function annotationReactionViewer(req: Request) {
  const actor = getActorInfo(req);
  return { actorType: actor.actorType, actorId: actor.actorId };
}
