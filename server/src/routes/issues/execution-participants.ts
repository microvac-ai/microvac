import type { normalizeIssueExecutionPolicy } from "../../services/issue-execution-policy.js";

export type NormalizedExecutionPolicy = NonNullable<
  ReturnType<typeof normalizeIssueExecutionPolicy>
>;
type ActivityExecutionParticipant = Pick<
  NormalizedExecutionPolicy["stages"][number]["participants"][number],
  "type" | "agentId" | "userId"
>;

function activityExecutionParticipantKey(
  participant: ActivityExecutionParticipant,
): string {
  return participant.type === "agent"
    ? `agent:${participant.agentId}`
    : `user:${participant.userId}`;
}

function summarizeExecutionParticipants(
  policy: NormalizedExecutionPolicy | null,
  stageType: NormalizedExecutionPolicy["stages"][number]["type"],
): ActivityExecutionParticipant[] {
  const stage = policy?.stages.find(
    (candidate) => candidate.type === stageType,
  );
  return (
    stage?.participants.map((participant) => ({
      type: participant.type,
      agentId: participant.agentId ?? null,
      userId: participant.userId ?? null,
    })) ?? []
  );
}

export function diffExecutionParticipants(
  previousPolicy: NormalizedExecutionPolicy | null,
  nextPolicy: NormalizedExecutionPolicy | null,
  stageType: NormalizedExecutionPolicy["stages"][number]["type"],
) {
  const previousParticipants = summarizeExecutionParticipants(
    previousPolicy,
    stageType,
  );
  const nextParticipants = summarizeExecutionParticipants(
    nextPolicy,
    stageType,
  );
  const previousByKey = new Map(
    previousParticipants.map((participant) => [
      activityExecutionParticipantKey(participant),
      participant,
    ]),
  );
  const nextByKey = new Map(
    nextParticipants.map((participant) => [
      activityExecutionParticipantKey(participant),
      participant,
    ]),
  );

  return {
    participants: nextParticipants,
    addedParticipants: nextParticipants.filter(
      (participant) =>
        !previousByKey.has(activityExecutionParticipantKey(participant)),
    ),
    removedParticipants: previousParticipants.filter(
      (participant) =>
        !nextByKey.has(activityExecutionParticipantKey(participant)),
    ),
  };
}
