import type { Request } from "express";
import { forbidden } from "../../errors.js";

export function assertActorMayWriteIssueScope(
  req: Request,
  requestedScope: unknown,
  existingScope?: string | null,
) {
  if (
    req.actor.type === "agent" &&
    requestedScope === "board" &&
    existingScope !== "board"
  ) {
    throw forbidden(
      existingScope === undefined
        ? "Only board users can create issues with scope 'board'"
        : "Only board users can promote issues to scope 'board'",
    );
  }
}
