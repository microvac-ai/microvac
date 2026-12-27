import type { parseIssueExecutionState } from "../../services/issue-execution-policy.js";

export type ParsedExecutionState = NonNullable<
  ReturnType<typeof parseIssueExecutionState>
>;

type ExecutionStageWakeContext = {
  wakeRole: "reviewer" | "approver" | "executor";
  stageId: string | null;
  stageType: ParsedExecutionState["currentStageType"];
  currentParticipant: ParsedExecutionState["currentParticipant"];
  returnAssignee: ParsedExecutionState["returnAssignee"];
  reviewRequest: ParsedExecutionState["reviewRequest"];
  lastDecisionOutcome: ParsedExecutionState["lastDecisionOutcome"];
  allowedActions: string[];
};

type StageWakeupInput = {
  issueId: string;
  previousState: ParsedExecutionState | null;
  nextState: ParsedExecutionState | null;
  interruptedRunId: string | null;
  requestedByActorType: "user" | "agent";
  requestedByActorId: string;
};

function executionPrincipalsEqual(
  left: ParsedExecutionState["currentParticipant"] | null,
  right: ParsedExecutionState["currentParticipant"] | null,
) {
  if (!left || !right || left.type !== right.type) return false;
  return left.type === "agent"
    ? left.agentId === right.agentId
    : left.userId === right.userId;
}

function buildExecutionStageWakeContext(input: {
  state: ParsedExecutionState;
  wakeRole: ExecutionStageWakeContext["wakeRole"];
  allowedActions: string[];
}): ExecutionStageWakeContext {
  return {
    wakeRole: input.wakeRole,
    stageId: input.state.currentStageId,
    stageType: input.state.currentStageType,
    currentParticipant: input.state.currentParticipant,
    returnAssignee: input.state.returnAssignee,
    reviewRequest: input.state.reviewRequest ?? null,
    lastDecisionOutcome: input.state.lastDecisionOutcome,
    allowedActions: input.allowedActions,
  };
}

function stageWakeup(
  input: StageWakeupInput,
  agentId: string,
  reason: string,
  executionStage: ExecutionStageWakeContext,
) {
  const { issueId, interruptedRunId } = input;
  const interruption = interruptedRunId ? { interruptedRunId } : {};
  return {
    agentId,
    wakeup: {
      source: "assignment" as const,
      triggerDetail: "system" as const,
      reason,
      payload: { issueId, mutation: "update", executionStage, ...interruption },
      requestedByActorType: input.requestedByActorType,
      requestedByActorId: input.requestedByActorId,
      contextSnapshot: {
        issueId,
        taskId: issueId,
        wakeReason: reason,
        source: "issue.execution_stage",
        executionStage,
        ...interruption,
      },
    },
  };
}

function agentIdOf(participant: ParsedExecutionState["currentParticipant"]) {
  return participant?.type === "agent" ? (participant.agentId ?? null) : null;
}

function buildPendingStageWakeup(input: StageWakeupInput, nextState: ParsedExecutionState) {
  const { previousState } = input;
  const agentId = agentIdOf(nextState.currentParticipant);
  const stageChanged =
    previousState?.status !== "pending" ||
    previousState.currentStageId !== nextState.currentStageId ||
    !executionPrincipalsEqual(previousState.currentParticipant ?? null, nextState.currentParticipant ?? null);
  if (!agentId || !stageChanged) return null;
  const isApproval = nextState.currentStageType === "approval";
  const executionStage = buildExecutionStageWakeContext({
    state: nextState,
    wakeRole: isApproval ? "approver" : "reviewer",
    allowedActions: ["approve", "request_changes"],
  });
  return stageWakeup(
    input, agentId, isApproval ? "execution_approval_requested" : "execution_review_requested", executionStage,
  );
}

function buildChangesRequestedWakeup(input: StageWakeupInput, nextState: ParsedExecutionState) {
  const { previousState } = input;
  const agentId = agentIdOf(nextState.returnAssignee);
  const becameChangesRequested =
    previousState?.status !== "changes_requested" ||
    previousState.lastDecisionId !== nextState.lastDecisionId ||
    !executionPrincipalsEqual(previousState.returnAssignee ?? null, nextState.returnAssignee ?? null);
  if (!agentId || !becameChangesRequested) return null;
  const executionStage = buildExecutionStageWakeContext({
    state: nextState,
    wakeRole: "executor",
    allowedActions: ["address_changes", "resubmit"],
  });
  return stageWakeup(input, agentId, "execution_changes_requested", executionStage);
}

export function buildExecutionStageWakeup(input: StageWakeupInput) {
  const { nextState } = input;
  if (nextState?.status === "pending") return buildPendingStageWakeup(input, nextState);
  if (nextState?.status === "changes_requested") return buildChangesRequestedWakeup(input, nextState);
  return null;
}
