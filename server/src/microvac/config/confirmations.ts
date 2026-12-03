import { randomUUID } from "node:crypto";
import type {
  MicrovacConfigActor,
  MicrovacConfigConfirmation,
  MicrovacConfigKey,
  MicrovacConfigOrigin,
  MicrovacConfirmationReason,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { readJsonFile, SerialQueue, writePrivateJsonFile } from "./json-file.js";

/**
 * Configuration confirmations (ADR 0014): a change the config tools hold
 * until a human answers. The desk stores them in a private file, asks the
 * human through a card, and applies the change once the card is accepted by
 * an instance admin. The LLM that asked never sees or answers the card.
 */

export const CONFIG_CONFIRMATIONS_FILENAME = "microvac-config-confirmations.json";

/** A pending change expires after this long without an answer. */
export const CONFIRMATION_TTL_MS = 24 * 60 * 60 * 1000;

/** Resolved confirmations kept for the history. */
export const MAX_CONFIRMATIONS = 500;

/** Where the card goes: an issue interaction, or none for an MCP elicitation card. */
export interface ConfirmationCardPlace {
  companyId: string;
  issueId: string | null;
  interactionId: string | null;
}

export type ConfirmationAnswer =
  | { status: "pending" }
  | { status: "accepted"; userId: string }
  | { status: "rejected"; userId: string | null; reason: string };

/** Asks a human and reads the answer back (the Microvac card on an issue, or an MCP elicitation card). */
export interface ConfirmationCard {
  /** Shows the card; throws an HttpError when the caller has nowhere to be asked. */
  ask(confirmation: MicrovacConfigConfirmation, key: MicrovacConfigKey): Promise<ConfirmationCardPlace>;
  answer(confirmation: MicrovacConfigConfirmation): Promise<ConfirmationAnswer>;
}

export interface ConfirmationRequest {
  key: MicrovacConfigKey;
  value: unknown;
  reason: MicrovacConfirmationReason;
  actor: MicrovacConfigActor;
  origin: MicrovacConfigOrigin;
  undoOf?: number | null;
}

/** Applies an accepted change; resolves with the journal numbers it added. */
export type ApplyConfirmed = (confirmation: MicrovacConfigConfirmation) => Promise<number[]>;

export class ConfirmationDesk {
  private data: MicrovacConfigConfirmation[] | null = null;
  private readonly queue = new SerialQueue();

  constructor(
    readonly filename: string,
    private readonly card: () => ConfirmationCard | null,
    private readonly now: () => Date = () => new Date(),
    private readonly ttlMs = CONFIRMATION_TTL_MS,
  ) {}

  /** Stores a pending change and asks a human; nothing is stored when the card cannot be shown. */
  async request(input: ConfirmationRequest): Promise<MicrovacConfigConfirmation> {
    const card = this.card();
    if (!card) throw new Error("No confirmation card is available");
    const created = this.now();
    const confirmation: MicrovacConfigConfirmation = {
      id: randomUUID(),
      key: input.key.key,
      value: input.value,
      before: input.key.value,
      reason: input.reason,
      status: "pending",
      actor: input.actor,
      origin: input.origin,
      undoOf: input.undoOf ?? null,
      companyId: null,
      issueId: null,
      interactionId: null,
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + this.ttlMs).toISOString(),
      resolvedAt: null,
      resolvedByUserId: null,
      error: null,
      changeNumbers: [],
    };
    const place = await card.ask(confirmation, input.key);
    Object.assign(confirmation, place);
    await this.mutate((list) => list.push(confirmation));
    return { ...confirmation };
  }

  /** Newest first. */
  async list(options: { status?: MicrovacConfigConfirmation["status"]; limit?: number } = {}): Promise<MicrovacConfigConfirmation[]> {
    await this.queue.idle();
    const limit = Math.max(1, Math.min(options.limit ?? 50, MAX_CONFIRMATIONS));
    return (await this.load())
      .filter((confirmation) => !options.status || confirmation.status === options.status)
      .slice(-limit)
      .reverse()
      .map((confirmation) => ({ ...confirmation }));
  }

  async get(id: string): Promise<MicrovacConfigConfirmation | null> {
    await this.queue.idle();
    const found = (await this.load()).find((confirmation) => confirmation.id === id);
    return found ? { ...found } : null;
  }

  async hasPending(): Promise<boolean> {
    await this.queue.idle();
    return (await this.load()).some((confirmation) => confirmation.status === "pending");
  }

  /**
   * Reads the answer of every pending change: applies the accepted ones,
   * closes the refused and expired ones. Runs one at a time.
   */
  settle(apply: ApplyConfirmed): Promise<void> {
    return this.queue.run(async () => {
      const card = this.card();
      const list = await this.load();
      let dirty = false;
      for (const confirmation of list) {
        if (confirmation.status !== "pending") continue;
        const now = this.now();
        if (now.getTime() >= Date.parse(confirmation.expiresAt)) {
          Object.assign(confirmation, { status: "expired", resolvedAt: now.toISOString() });
          dirty = true;
          continue;
        }
        if (!card) continue;
        let answer: ConfirmationAnswer;
        try {
          answer = await card.answer(confirmation);
        } catch (error) {
          logger.warn({ err: error, confirmationId: confirmation.id }, "configuration confirmation answer could not be read");
          continue;
        }
        if (answer.status === "pending") continue;
        dirty = true;
        confirmation.resolvedAt = now.toISOString();
        confirmation.resolvedByUserId = answer.userId;
        if (answer.status === "rejected") {
          Object.assign(confirmation, { status: "rejected", error: answer.reason });
          continue;
        }
        try {
          confirmation.changeNumbers = await apply({ ...confirmation });
          confirmation.status = "applied";
        } catch (error) {
          Object.assign(confirmation, { status: "failed", error: error instanceof Error ? error.message : String(error) });
        }
      }
      if (dirty) await this.save(list);
    });
  }

  private mutate(change: (list: MicrovacConfigConfirmation[]) => void): Promise<void> {
    return this.queue.run(async () => {
      const list = await this.load();
      change(list);
      await this.save(list);
    });
  }

  private async save(list: MicrovacConfigConfirmation[]): Promise<void> {
    const pending = list.filter((confirmation) => confirmation.status === "pending");
    const resolved = list.filter((confirmation) => confirmation.status !== "pending");
    const kept = [...resolved.slice(-MAX_CONFIRMATIONS), ...pending].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    list.splice(0, list.length, ...kept);
    await writePrivateJsonFile(this.filename, { confirmations: list });
  }

  private async load(): Promise<MicrovacConfigConfirmation[]> {
    if (this.data) return this.data;
    const stored = await readJsonFile<{ confirmations?: unknown }>(this.filename);
    this.data = Array.isArray(stored?.confirmations) ? (stored.confirmations as MicrovacConfigConfirmation[]) : [];
    return this.data;
  }
}
