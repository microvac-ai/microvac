import { readFileSync } from "node:fs";
import type {
  MicrovacGlobalPolicies,
  MicrovacGlobalPolicy,
  MicrovacGlobalPolicyActor,
  MicrovacGlobalPolicyChange,
  MicrovacGlobalPolicyId,
  MicrovacGlobalPolicySwitchResult,
} from "@paperclipai/shared";
import { isMicrovacGlobalPolicyId, registerMicrovacGlobalPoliciesPromptSource } from "@paperclipai/shared";
import { conflict, notFound } from "../../errors.js";
import { SerialQueue, writePrivateJsonFile } from "../config/json-file.js";
import { GLOBAL_POLICY_CATALOG, globalPolicyDefinition } from "./catalog.js";

/**
 * State and journal of the Microvac global policies, in one private JSON file
 * next to `microvac.yml` (mode 0600), like the other Microvac instance stores.
 * A switch writes the new state and its journal entry in the same atomic file
 * replacement: either both are saved or neither is. Switches run one after the
 * other; `expectedRevision` refuses one that was decided on a stale state.
 *
 * Guards read the state synchronously from memory. Until a policy is switched,
 * or when the file cannot be read, it keeps its catalog default.
 */

export const GLOBAL_POLICIES_FILENAME = "microvac-global-policies.json";

/** Oldest journal entries are dropped past this many; their numbers are never reused. */
export const MAX_GLOBAL_POLICY_CHANGES = 5000;

interface StoredPolicyState {
  enabled: boolean;
  changedAt: string;
  changedBy: MicrovacGlobalPolicyActor;
}

interface StoreFile {
  revision: number;
  nextNumber: number;
  policies: Partial<Record<MicrovacGlobalPolicyId, StoredPolicyState>>;
  changes: MicrovacGlobalPolicyChange[];
}

const EMPTY: StoreFile = { revision: 0, nextNumber: 1, policies: {}, changes: [] };

function parseStoreFile(raw: unknown): StoreFile {
  if (!raw || typeof raw !== "object") throw new Error("not an object");
  const file = raw as Partial<StoreFile>;
  const changes = Array.isArray(file.changes) ? file.changes.filter((change) => isMicrovacGlobalPolicyId(change?.policyId)) : [];
  const policies: StoreFile["policies"] = {};
  for (const [id, state] of Object.entries(file.policies ?? {})) {
    if (isMicrovacGlobalPolicyId(id) && state && typeof state.enabled === "boolean") policies[id] = state;
  }
  const highest = changes.reduce((max, change) => Math.max(max, change.number), 0);
  return {
    revision: typeof file.revision === "number" ? file.revision : 0,
    nextNumber: Math.max(typeof file.nextNumber === "number" ? file.nextNumber : 1, highest + 1),
    policies,
    changes,
  };
}

export class GlobalPolicyStore {
  private data: StoreFile | null = null;
  private unreadable: Error | null = null;
  private readonly queue = new SerialQueue();

  constructor(
    readonly filename: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** True when the policy is on; reads memory only, so a guard can call it on every request. */
  isEnabled(id: MicrovacGlobalPolicyId): boolean {
    const stored = this.load().policies[id];
    return stored ? stored.enabled : (globalPolicyDefinition(id)?.defaultEnabled ?? false);
  }

  list(): MicrovacGlobalPolicies {
    const data = this.load();
    return { revision: data.revision, policies: GLOBAL_POLICY_CATALOG.map((definition) => this.project(data, definition.id)) };
  }

  /** Newest first; `before` pages to older entries. */
  changes(options: { limit?: number; before?: number } = {}): MicrovacGlobalPolicyChange[] {
    const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
    return this.load()
      .changes.filter((change) => options.before === undefined || change.number < options.before)
      .slice(-limit)
      .reverse();
  }

  /** Turns a policy on or off and journals the switch with its actor, in one atomic write. */
  switch(
    id: string,
    input: { enabled: boolean; expectedRevision?: number; actor: MicrovacGlobalPolicyActor },
  ): Promise<MicrovacGlobalPolicySwitchResult> {
    return this.queue.run(async () => {
      if (!isMicrovacGlobalPolicyId(id) || !globalPolicyDefinition(id)) throw notFound(`Unknown global policy: ${id}`);
      const data = this.load();
      if (this.unreadable) {
        throw conflict("The global policies file cannot be read; fix or remove it before switching a policy", {
          code: "global_policies_unreadable",
          filename: this.filename,
        });
      }
      if (input.expectedRevision !== undefined && input.expectedRevision !== data.revision) {
        throw conflict("Global policies changed meanwhile; reload them and try again", {
          code: "global_policies_revision_mismatch",
          expectedRevision: input.expectedRevision,
          revision: data.revision,
        });
      }
      const previousEnabled = this.isEnabled(id);
      if (previousEnabled === input.enabled) {
        return { changed: false, revision: data.revision, policy: this.project(data, id), change: null };
      }
      const at = this.now().toISOString();
      const revision = data.revision + 1;
      const change: MicrovacGlobalPolicyChange = {
        number: data.nextNumber,
        policyId: id,
        enabled: input.enabled,
        previousEnabled,
        revision,
        actor: { type: input.actor.type, id: input.actor.id },
        at,
      };
      const changes = [...data.changes, change].slice(-MAX_GLOBAL_POLICY_CHANGES);
      const next: StoreFile = {
        revision,
        nextNumber: data.nextNumber + 1,
        policies: { ...data.policies, [id]: { enabled: input.enabled, changedAt: at, changedBy: change.actor } },
        changes,
      };
      await writePrivateJsonFile(this.filename, next);
      this.data = next;
      return { changed: true, revision, policy: this.project(next, id), change };
    });
  }

  private project(data: StoreFile, id: MicrovacGlobalPolicyId): MicrovacGlobalPolicy {
    const definition = globalPolicyDefinition(id)!;
    const stored = data.policies[id];
    return {
      id,
      title: definition.title,
      instructions: definition.instructions,
      enforcement: definition.enforcement,
      defaultEnabled: definition.defaultEnabled,
      enabled: stored ? stored.enabled : definition.defaultEnabled,
      changedAt: stored?.changedAt ?? null,
      changedBy: stored?.changedBy ?? null,
    };
  }

  private load(): StoreFile {
    if (this.data) return this.data;
    try {
      this.data = parseStoreFile(JSON.parse(readFileSync(this.filename, "utf8")));
      this.unreadable = null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.data = { ...EMPTY };
      } else {
        // Keep the catalog defaults (every guard on by default) and refuse writes
        // that would overwrite the journal; the next read retries the file.
        this.unreadable = error as Error;
        return { ...EMPTY };
      }
    }
    return this.data;
  }
}

let active: GlobalPolicyStore | null = null;

export function activeGlobalPolicies(): GlobalPolicyStore | null {
  return active;
}

export function mountGlobalPolicies(store: GlobalPolicyStore): () => void {
  active = store;
  // Registers the same store as the in-process source every adapter's buildPrompt
  // reads through activeMicrovacGlobalPoliciesPromptBlock() (packages/shared).
  const unregisterPromptSource = registerMicrovacGlobalPoliciesPromptSource(() => store.list().policies);
  return () => {
    unregisterPromptSource();
    if (active === store) active = null;
  };
}

/**
 * The state a guard applies: the mounted store's, or the catalog default when
 * no store is mounted (a server started without the Microvac kernel).
 */
export function isGlobalPolicyEnabled(id: MicrovacGlobalPolicyId): boolean {
  return active ? active.isEnabled(id) : (globalPolicyDefinition(id)?.defaultEnabled ?? false);
}
