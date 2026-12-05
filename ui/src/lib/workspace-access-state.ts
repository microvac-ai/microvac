import { t as T } from "@/i18n";
import type {
  WorkspaceOperation,
  WorkspaceReadiness,
  WorkspaceReadinessState,
  WorkspaceRuntimeService,
} from "@paperclipai/shared";

/**
 * Derives the workspace access state the UI shows (PAP-17572).
 *
 * The board cannot read a cloned workspace's protected health directly, so state
 * comes from three server-side facts it *can* see: the live runtime rows, the
 * workspace operation log, and the readiness the control plane reported when it
 * last tried to mint a login handoff.
 *
 * Every state carries one concrete next action. The failure this replaces was a
 * generic "Load failed" (or worse, a green badge) that told an operator nothing
 * about whether to wait, start, repair, or read a log.
 */

export type WorkspaceAccessActionKind =
  | "open"
  | "start"
  | "repair"
  | "view_logs"
  /** Nothing to do but wait for a running operation. */
  | "wait";

export type WorkspaceAccessAction = {
  kind: WorkspaceAccessActionKind;
  label: string;
};

export type WorkspaceAccessNotice = {
  title: string;
  description: string;
  action: WorkspaceAccessAction;
};

export type WorkspaceAccessDisplayState = WorkspaceReadinessState | "stopped";

export type WorkspaceAccessState = {
  state: WorkspaceAccessDisplayState;
  title: string;
  description: string;
  action: WorkspaceAccessAction;
  /** True when a password-independent handoff is the expected way in. */
  handoffAvailable: boolean;
  /** A non-blocking historical failure that is still useful to inspect. */
  secondaryNotice?: WorkspaceAccessNotice;
};

/** What the control plane said the last time a handoff was requested. */
export type WorkspaceLoginHandoffFailureInfo = {
  reason: string;
  detail?: string | null;
  readiness?: WorkspaceReadiness | null;
};

function latestOperation(operations: WorkspaceOperation[], phase: WorkspaceOperation["phase"]) {
  return operations.find((operation) => operation.phase === phase) ?? null;
}

function describeSeedPhase(readiness: WorkspaceReadiness | null | undefined): string | null {
  if (!readiness?.failurePhase && !readiness?.seedPhase) return null;
  return readiness.failurePhase ?? readiness.seedPhase ?? null;
}

function timestampMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function failedRepairNotice(repair: WorkspaceOperation): WorkspaceAccessNotice {
  const phase = typeof repair.metadata?.repairPhase === "string" ? repair.metadata.repairPhase : null;
  return {
    title: T("lib.workspaceAccessState.repairFailed"),
    description: phase
      ? T("lib.workspaceAccessState.theRepairStoppedDuring", { phase })
      : T("lib.workspaceAccessState.theRepairStoppedBefore"),
    action: { kind: "view_logs", label: T("lib.workspaceAccessState.viewRepairLog") },
  };
}

function failedProvisionNotice(provision: WorkspaceOperation): WorkspaceAccessNotice {
  const phase = typeof provision.metadata?.seedFailurePhase === "string"
    ? provision.metadata.seedFailurePhase
    : null;
  return {
    title: T("lib.workspaceAccessState.databaseProvisioningFailed"),
    description: phase
      ? T("lib.workspaceAccessState.theEarlierCloneAttempt", { phase })
      : T("lib.workspaceAccessState.anEarlierCloneAttempt"),
    action: { kind: "view_logs", label: T("lib.workspaceAccessState.viewProvisioningLog") },
  };
}

const HANDOFF_REASON_COPY: Record<string, string> = {
  get handoff_not_configured() { return T("lib.workspaceAccessState.thisInstanceHasNo"); },
  get no_board_identity() { return T("lib.workspaceAccessState.yourSessionHasNo"); },
  get runtime_not_running() { return T("lib.workspaceAccessState.noHealthyRuntimeService"); },
  get runtime_url_unusable() { return T("lib.workspaceAccessState.theRuntimeRowIs", { product: "Paperclip" }); },
  get workspace_not_ready() { return T("lib.workspaceAccessState.theClonedDatabaseIs"); },
};

const READINESS_FAILURE_COPY: Record<string, string> = {
  get database_unreachable() { return T("lib.workspaceAccessState.theIsolatedDatabaseIs"); },
  get clone_data_missing() { return T("lib.workspaceAccessState.theCloneRestoredNo"); },
  get clone_data_unreadable() { return T("lib.workspaceAccessState.theClonedProductTables"); },
  get cloned_membership_missing() { return T("lib.workspaceAccessState.noClonedUserHas"); },
  get cloned_identity_unreadable() { return T("lib.workspaceAccessState.theClonedIdentityTables"); },
  get auth_handoff_not_configured() { return T("lib.workspaceAccessState.theWorkspaceWasStarted"); },
  get seed_manifest_unreadable() { return T("lib.workspaceAccessState.theSeedManifestIs"); },
};

/**
 * Human cause for a readiness rejection, preferring the specific recorded phase
 * over a generic sentence so the copy names what to fix.
 */
export function describeWorkspaceReadinessCause(
  failure: WorkspaceLoginHandoffFailureInfo | null | undefined,
): string | null {
  if (!failure) return null;
  const phase = describeSeedPhase(failure.readiness);
  if (phase && READINESS_FAILURE_COPY[phase]) return READINESS_FAILURE_COPY[phase];
  if (phase) return T("lib.workspaceAccessState.lastRecordedPhasePhase", { phase });
  if (failure.detail && READINESS_FAILURE_COPY[failure.detail]) return READINESS_FAILURE_COPY[failure.detail];
  return HANDOFF_REASON_COPY[failure.reason] ?? null;
}

export function resolveWorkspaceAccessState(input: {
  runtimeServices: WorkspaceRuntimeService[] | null | undefined;
  operations: WorkspaceOperation[] | null | undefined;
  handoffFailure?: WorkspaceLoginHandoffFailureInfo | null;
}): WorkspaceAccessState {
  const operations = input.operations ?? [];
  const runtimeServices = input.runtimeServices ?? [];
  const repair = latestOperation(operations, "workspace_repair");
  const provision =
    latestOperation(operations, "workspace_seed")
    ?? latestOperation(operations, "workspace_runtime_provision")
    ?? latestOperation(operations, "workspace_provision");
  const failure = input.handoffFailure ?? null;
  const cause = describeWorkspaceReadinessCause(failure);
  const handoffAvailable = failure?.reason !== "handoff_not_configured" && failure?.reason !== "no_board_identity";
  const servingService = runtimeServices.find(
    (service) => service.status === "running" && service.healthStatus === "healthy" && service.url,
  );
  const startingService = runtimeServices.find(
    (service) => service.status === "provisioning" || service.status === "starting",
  );
  const repairFinishedAt = timestampMs(repair?.finishedAt);
  const servingServiceStartedAt = timestampMs(servingService?.startedAt);
  const provisionFinishedAt = timestampMs(provision?.finishedAt);
  const readinessConfirmsServing = Boolean(servingService && failure?.readiness?.state === "ready");
  const runtimeStartedAfterRepair = repairFinishedAt !== null
    && servingServiceStartedAt !== null
    && repairFinishedAt < servingServiceStartedAt;
  const repairFailureWasSuperseded = repair?.status === "failed" && Boolean(
    servingService
    && (readinessConfirmsServing || runtimeStartedAfterRepair),
  );
  const successfulRepairFinishedAt = repair?.status === "succeeded"
    ? timestampMs(repair.finishedAt)
    : null;
  // A failed seed is historical once the workspace is demonstrably serving,
  // or once a later repair has replaced and revalidated that database.
  const provisionFailureWasSuperseded = provision?.status === "failed" && Boolean(
    servingService
    || (
      provisionFinishedAt !== null
      && successfulRepairFinishedAt !== null
      && provisionFinishedAt < successfulRepairFinishedAt
    ),
  );
  const secondaryNotice = repair?.status === "failed" && repairFailureWasSuperseded
    ? failedRepairNotice(repair)
    : provision?.status === "failed" && provisionFailureWasSuperseded
      ? failedProvisionNotice(provision)
      : undefined;

  // A live repair outranks everything: it is already changing the answer.
  if (repair?.status === "running") {
    const phase = typeof repair.metadata?.repairPhase === "string" ? repair.metadata.repairPhase : null;
    return {
      state: "repairing",
      title: T("lib.workspaceAccessState.repairingWorkspaceDatabase"),
      description: phase
        ? T("lib.workspaceAccessState.onlyTheIsolatedDatabase", { phase })
        : T("lib.workspaceAccessState.onlyTheIsolatedDatabase2"),
      action: { kind: "wait", label: T("lib.workspaceAccessState.repairInProgress") },
      handoffAvailable,
    };
  }
  if (repair?.status === "failed" && !repairFailureWasSuperseded) {
    const notice = failedRepairNotice(repair);
    return {
      state: "failed",
      ...notice,
      handoffAvailable,
    };
  }

  if (provision?.status === "running") {
    return {
      state: "provisioning",
      title: T("lib.workspaceAccessState.provisioningDatabase"),
      description: T("lib.workspaceAccessState.restoringTheIsolatedDatabase"),
      action: { kind: "wait", label: T("lib.workspaceAccessState.provisioning") },
      handoffAvailable,
    };
  }
  if (provision?.status === "failed" && !provisionFailureWasSuperseded) {
    const seedPhase = typeof provision.metadata?.seedFailurePhase === "string"
      ? provision.metadata.seedFailurePhase
      : null;
    return {
      state: "failed",
      title: T("lib.workspaceAccessState.databaseProvisioningFailed"),
      description: seedPhase
        ? T("lib.workspaceAccessState.theCloneFailedDuring", { seedPhase })
        : T("lib.workspaceAccessState.theCloneDidNot"),
      action: { kind: "repair", label: T("lib.workspaceAccessState.repairWorkspace") },
      handoffAvailable,
    };
  }

  // Readiness the control plane actually observed beats anything inferred from
  // runtime rows, because it is the only signal that looked inside the clone.
  const staleNotReadyFailure = failure?.reason === "workspace_not_ready" && readinessConfirmsServing;
  if (failure && !staleNotReadyFailure) {
    if (failure.reason === "runtime_not_running" && !servingService && !startingService) {
      return {
        state: "stopped",
        title: T("lib.workspaceAccessState.workspaceIsNotRunning"),
        description: T("lib.workspaceAccessState.startTheWorkspaceRuntime"),
        action: { kind: "start", label: T("lib.workspaceAccessState.startWorkspace") },
        handoffAvailable,
      };
    }
    if (failure.reason === "workspace_not_ready" || failure.reason === "runtime_url_unusable") {
      const readinessState = failure.readiness?.state;
      const validating = readinessState === "validating" || readinessState === "provisioning";
      return {
        state: validating ? "validating" : "degraded",
        title: validating ? T("lib.workspaceAccessState.validatingClone") : T("lib.workspaceAccessState.workspaceIsDegraded"),
        description: [
          cause ?? T("lib.workspaceAccessState.theWorkspaceIsServing"),
          validating ? T("lib.workspaceAccessState.productIsStillConfirming", { product: "Paperclip" }) : T("lib.workspaceAccessState.oneBoundedRepairReplaces"),
        ].join(" "),
        action: validating
          ? { kind: "wait", label: T("lib.workspaceAccessState.validating") }
          : { kind: "repair", label: T("lib.workspaceAccessState.repairWorkspace") },
        handoffAvailable,
      };
    }
    if (!handoffAvailable) {
      return {
        state: servingService ? "ready" : "degraded",
        title: servingService ? T("lib.workspaceAccessState.readySnapshotLocalSign") : T("lib.workspaceAccessState.workspaceIsDegraded"),
        description: cause ?? T("lib.workspaceAccessState.openingTheBoardWill"),
        action: servingService
          ? { kind: "open", label: T("lib.workspaceAccessState.openWorkspace") }
          : { kind: "start", label: T("lib.workspaceAccessState.startWorkspace") },
        handoffAvailable: false,
        secondaryNotice,
      };
    }
  }

  if (startingService) {
    return {
      state: "provisioning",
      title: T("lib.workspaceAccessState.workspaceIsStarting"),
      description: T("lib.workspaceAccessState.productIsStartingThe", { product: "Paperclip" }),
      action: { kind: "wait", label: T("lib.workspaceAccessState.startingWorkspace") },
      handoffAvailable,
    };
  }

  if (servingService) {
    return {
      state: "ready",
      title: T("lib.workspaceAccessState.ready"),
      description: T("lib.workspaceAccessState.openingTheWorkspaceSigns"),
      action: { kind: "open", label: T("lib.workspaceAccessState.openWorkspace") },
      handoffAvailable,
      secondaryNotice,
    };
  }

  const unhealthyService = runtimeServices.find(
    (service) => service.status === "running" && service.healthStatus !== "healthy",
  );
  if (unhealthyService) {
    return {
      state: "degraded",
      title: T("lib.workspaceAccessState.workspaceIsDegraded"),
      description: cause
        ?? T("lib.workspaceAccessState.theRuntimeIsUp", { product: "Paperclip" }),
      action: { kind: "repair", label: T("lib.workspaceAccessState.repairWorkspace") },
      handoffAvailable,
    };
  }

  return {
    state: "stopped",
    title: T("lib.workspaceAccessState.workspaceIsNotRunning"),
    description: T("lib.workspaceAccessState.startTheWorkspaceRuntime"),
    action: { kind: "start", label: T("lib.workspaceAccessState.startWorkspace") },
    handoffAvailable,
  };
}
