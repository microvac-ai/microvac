import type { Context } from "@deepseek-ai/cordis";
// Module augmentation side effect only: declares `Fiber.entry`, written by the
// loader's own `internal/plugin` listener (see `loaderEntryName` below).
import type {} from "@deepseek-ai/cordis-plugin-loader";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { publications } from "@paperclipai/db";
import {
  approvePhase,
  authorizeSend,
  createPublication,
  InvalidPublicationTransitionError,
  isPublicationType,
  isPublicationValidationPhase,
  markContentChanged,
  proposeScheduledDate,
  recordOutcome,
  requestRework,
  startValidation,
  type PublicationOutcome,
  type PublicationPhaseApprovals,
  type PublicationState,
  type PublicationStatus,
  type PublicationType,
  type PublicationValidationPhase,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { logActivity } from "../../services/activity-log.js";

/**
 * Publications V1 service (MON-1676, plan of MON-1545), the server side of
 * the `publications` plugin's backend gating (MON-1838, ADR 0037, following
 * the `taskRoutingPort` pattern: MON-1837 lets a bundled plugin open a port
 * that starts and stops with it, and the business logic — direct database
 * access, transactions, optimistic locking — stays here rather than moving
 * into the plugin package, since it is not swappable third-party logic).
 * Owns every write to the `publications` table: this is the only place
 * status, phaseApprovals or version are computed. Callers (routes) never
 * compute or pass guarded state; they pass the client-provided fields (type,
 * content) and an expected version, and read back what the guard in
 * packages/shared/src/microvac/publications.ts decided.
 *
 * Concurrency: every mutation is a single `UPDATE ... WHERE version =
 * :expectedVersion` inside the same transaction as its `logActivity` entry
 * (pattern: decision-retention.ts archive/revive). A publication is locked
 * with `for("update")` before its guard runs so two concurrent requests
 * never compute the next state from the same stale row.
 *
 * Activation: `publicationsActive()` reports whether the `publications`
 * plugin is currently running; the routes (`./routes.js`) answer 404 while
 * it is off, and the due-wake scan (`./due-wake-scan.js`) skips its scan.
 * `activatePublications()` is called once, by the plugin's own host face
 * (`packages/microvac-publications/src/index.js`), in the Cordis context it
 * opens its port in — never by the kernel directly.
 */

export type PublicationMutationActor = {
  actorType: "agent" | "user";
  actorId: string;
  agentId: string | null;
  userId: string | null;
  runId: string | null;
  agentApiKeyId: string | null;
  responsibleUserId: string | null;
  /**
   * Whether this actor is a human, board-authenticated session (not an agent
   * run), per the deployment-mode-corrected actor classification in
   * server/src/routes/authz.ts (`req.actor.type === "board"`). Send
   * authorization is reserved to this class of actor (ticket requirement:
   * distinct from editorial validation, no connector, no actual send).
   *
   * MON-1677 verified the `local_trusted` deployment-mode semantics this
   * depends on: with no login, `actorMiddleware` only grants a bearer-less
   * request implicit board access when
   * `localAgentProcessBoundary.grantsImplicitBoard` (server/src/middleware/
   * local-agent-process-boundary.ts) classifies the calling OS process as
   * not an agent run; an agent-run process calling this API directly,
   * without its own agent key, is downgraded to `{ type: "none" }` and
   * rejected, never elevated to "human". See
   * local-agent-process-boundary.test.ts (process-spawning unit coverage)
   * and send-authorization-local-trusted.test.ts (this guarantee exercised
   * end to end through `authorize-send`).
   */
  isHuman: boolean;
};

export interface Publication {
  id: string;
  companyId: string;
  type: PublicationType;
  status: PublicationStatus;
  phaseApprovals: PublicationPhaseApprovals;
  content: Record<string, unknown>;
  scheduledAt: Date | null;
  outcomeLink: string | null;
  version: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PublicationItemResult<T> =
  | { ok: true; id: string; publication: T }
  | { ok: false; id: string; error: string; code: string };

function toPublication(row: typeof publications.$inferSelect): Publication {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    status: row.status,
    phaseApprovals: row.phaseApprovals ?? {},
    content: row.content ?? {},
    scheduledAt: row.scheduledAt ?? null,
    outcomeLink: row.outcomeLink ?? null,
    version: row.version,
    createdByAgentId: row.createdByAgentId ?? null,
    createdByUserId: row.createdByUserId ?? null,
    createdByRunId: row.createdByRunId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function guardedState(row: typeof publications.$inferSelect): PublicationState {
  return { type: row.type, status: row.status, phaseApprovals: row.phaseApprovals ?? {} };
}

function transitionError(err: unknown): never {
  if (err instanceof InvalidPublicationTransitionError) {
    throw unprocessable(err.message, { code: "invalid_publication_transition" });
  }
  throw err;
}

async function recordActivity(
  db: Db,
  actor: PublicationMutationActor,
  input: { companyId: string; action: string; entityId: string; details?: Record<string, unknown> },
) {
  await logActivity(db, {
    companyId: input.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    responsibleUserIdOverride: actor.responsibleUserId,
    action: input.action,
    entityType: "publication",
    entityId: input.entityId,
    details: input.details ?? null,
  });
}

export type BulkDecision =
  | { id: string; expectedVersion: number; decision: "approve"; phase: string }
  | { id: string; expectedVersion: number; decision: "rework"; affectedPhases: string[] };

export function publicationsService(db: Db) {
  async function get(companyId: string, id: string): Promise<Publication | null> {
    const [row] = await db.select().from(publications).where(and(eq(publications.id, id), eq(publications.companyId, companyId)));
    return row ? toPublication(row) : null;
  }

  async function list(companyId: string): Promise<Publication[]> {
    const rows = await db.select().from(publications).where(eq(publications.companyId, companyId));
    return rows.map(toPublication);
  }

  async function create(input: {
    companyId: string;
    type: string;
    content?: Record<string, unknown>;
    actor: PublicationMutationActor;
  }): Promise<Publication> {
    if (!isPublicationType(input.type)) throw badRequest(`Unknown publication type "${input.type}"`);
    const state = createPublication(input.type);
    return db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.insert(publications).values({
        companyId: input.companyId,
        type: state.type,
        status: state.status,
        phaseApprovals: state.phaseApprovals,
        content: input.content ?? {},
        createdByAgentId: input.actor.agentId,
        createdByUserId: input.actor.userId,
        createdByRunId: input.actor.runId,
      }).returning();
      if (!row) throw new Error("Publication insert returned no row");
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.created",
        entityId: row.id,
        details: { type: state.type },
      });
      return toPublication(row);
    });
  }

  /** Single guarded transition, locked and version-checked in one transaction. */
  async function transition(input: {
    companyId: string;
    id: string;
    expectedVersion: number;
    actor: PublicationMutationActor;
    action: string;
    apply: (state: PublicationState) => PublicationState;
    details?: Record<string, unknown>;
  }): Promise<Publication> {
    return db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = input.apply(guardedState(row));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: input.action,
        entityId: input.id,
        details: { ...input.details, fromStatus: row.status, toStatus: next.status },
      });
      return toPublication(updated);
    });
  }

  async function startPublicationValidation(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    return transition({ ...input, action: "publication.validation_started", apply: startValidation });
  }

  async function approvePublicationPhase(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; phase: string;
  }) {
    if (!isPublicationValidationPhase(input.phase)) throw badRequest(`Unknown validation phase "${input.phase}"`);
    const phase = input.phase;
    return transition({
      ...input,
      action: "publication.phase_approved",
      apply: (state) => approvePhase(state, phase),
      details: { phase },
    });
  }

  /**
   * Send authorization (ticket requirement): reserved to a human actor,
   * distinct from editorial validation. No connector is invoked here or
   * anywhere else in this tranche; this only flips the guarded status.
   */
  async function authorizePublicationSend(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    if (!input.actor.isHuman) {
      throw forbidden("Send authorization is reserved to a human actor, distinct from editorial validation", { code: "publication_send_authorization_requires_human" });
    }
    return transition({ ...input, action: "publication.send_authorized", apply: authorizeSend });
  }

  async function recordPublicationOutcome(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; outcome: string; link?: string | null;
  }): Promise<Publication> {
    const outcome = input.outcome as PublicationOutcome;
    if (!["published", "to_verify", "failed"].includes(outcome)) throw badRequest(`Unknown outcome "${input.outcome}"`);
    const link = input.link ?? null;
    return db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = recordOutcome(guardedState(row), outcome, link);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        outcomeLink: outcome === "published" ? link : null,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.outcome_recorded",
        entityId: input.id,
        details: { outcome, link, fromStatus: row.status, toStatus: next.status },
      });
      return toPublication(updated);
    });
  }

  /**
   * Proposes or changes the send date (ticket acceptance criterion: "date
   * proposée par l'agent et modifiable"). Any actor (agent or human) may
   * call this; only the guard-enforced status ("scheduled") gates it. Never
   * clears a past date on its own — a missed deadline is caught up by
   * calling this again with a new date, never silently abandoned.
   */
  async function setScheduledDate(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; scheduledAt: Date;
  }): Promise<Publication> {
    return db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      try {
        proposeScheduledDate(guardedState(row), input.scheduledAt);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        scheduledAt: input.scheduledAt,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.scheduled_date_set",
        entityId: input.id,
        details: { scheduledAt: input.scheduledAt.toISOString() },
      });
      return toPublication(updated);
    });
  }

  /** Rows shared by `listDue` and `listAllDue`: every "scheduled" publication,
   * company-scoped or not. The due-date comparison itself stays in one place
   * (below), so the two read paths can never diverge on what "due" means. */
  async function scheduledRows(companyId?: string) {
    return db.select().from(publications).where(
      companyId ? and(eq(publications.companyId, companyId), eq(publications.status, "scheduled"))
        : eq(publications.status, "scheduled"),
    );
  }

  /** Every scheduled publication whose send date has passed (ticket acceptance criterion: "échéance manquée rattrapée, pas abandonnée" — this is the read path a wake/catch-up mechanism scans). */
  async function listDue(companyId: string, now: Date = new Date()): Promise<Publication[]> {
    const rows = await scheduledRows(companyId);
    return rows.filter((row) => row.scheduledAt !== null && row.scheduledAt.getTime() <= now.getTime()).map(toPublication);
  }

  /**
   * `listDue` across every company, for the periodic cross-company wake scan
   * (MON-1792): the single source of truth for "due" stays in `scheduledRows`
   * plus the same comparison `listDue` uses, so this is never a second,
   * divergent definition of "due" — only a wider read of it.
   */
  async function listAllDue(now: Date = new Date()): Promise<Publication[]> {
    const rows = await scheduledRows();
    return rows.filter((row) => row.scheduledAt !== null && row.scheduledAt.getTime() <= now.getTime()).map(toPublication);
  }

  async function markPublicationContentChanged(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    return transition({ ...input, action: "publication.content_changed", apply: markContentChanged });
  }

  /**
   * Direct-edit retouche mode (plan decision 5, acceptance criterion "retouche
   * directe"): replaces the stored content and, per plan decision 11, applies
   * the same `markContentChanged` guard mark-content-changed does (draft
   * content edits do not move status; content changed after any phase was
   * already approved resets every approval and sends the publication back to
   * its type's first validation phase; edits are refused after a terminal
   * outcome). Locked and version-checked like every other mutation.
   */
  async function updatePublicationContent(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; content: Record<string, unknown>;
  }): Promise<Publication> {
    return db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = markContentChanged(guardedState(row));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        content: input.content,
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.content_updated",
        entityId: input.id,
        details: { fromStatus: row.status, toStatus: next.status },
      });
      return toPublication(updated);
    });
  }

  async function requestPublicationRework(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; affectedPhases: string[];
  }) {
    const invalid = input.affectedPhases.filter((phase) => !isPublicationValidationPhase(phase));
    if (invalid.length > 0) throw badRequest(`Unknown validation phase(s): ${invalid.join(", ")}`);
    const affectedPhases = input.affectedPhases as PublicationValidationPhase[];
    return transition({
      ...input,
      action: "publication.rework_requested",
      apply: (state) => requestRework(state, affectedPhases),
      details: { affectedPhases },
    });
  }

  /** Bulk creation: each item created independently; per-item results, so one bad item does not fail the batch. */
  async function bulkCreate(input: {
    companyId: string;
    items: Array<{ type: string; content?: Record<string, unknown> }>;
    actor: PublicationMutationActor;
  }): Promise<PublicationItemResult<Publication>[]> {
    const results: PublicationItemResult<Publication>[] = [];
    for (const [index, item] of input.items.entries()) {
      const id = `#${index}`;
      try {
        const created = await create({ companyId: input.companyId, type: item.type, content: item.content, actor: input.actor });
        results.push({ ok: true, id, publication: created });
      } catch (err) {
        const httpError = err as { message?: string; status?: number };
        results.push({ ok: false, id, error: httpError.message ?? "Creation failed", code: httpError.status === 400 ? "invalid_publication_type" : "creation_failed" });
      }
    }
    return results;
  }

  /**
   * Bulk decisions: approve or rework several publications in one call.
   * Exact duplicate publication ids within the same batch are rejected
   * (per-item, without touching the row) rather than applied twice.
   */
  async function bulkDecide(input: {
    companyId: string;
    decisions: BulkDecision[];
    actor: PublicationMutationActor;
  }): Promise<PublicationItemResult<Publication>[]> {
    const seen = new Set<string>();
    const results: PublicationItemResult<Publication>[] = [];
    for (const decision of input.decisions) {
      if (seen.has(decision.id)) {
        results.push({ ok: false, id: decision.id, error: "Duplicate publication id in the same batch", code: "duplicate_in_batch" });
        continue;
      }
      seen.add(decision.id);
      try {
        const updated = decision.decision === "approve"
          ? await approvePublicationPhase({ companyId: input.companyId, id: decision.id, expectedVersion: decision.expectedVersion, actor: input.actor, phase: decision.phase })
          : await requestPublicationRework({ companyId: input.companyId, id: decision.id, expectedVersion: decision.expectedVersion, actor: input.actor, affectedPhases: decision.affectedPhases });
        results.push({ ok: true, id: decision.id, publication: updated });
      } catch (err) {
        const httpError = err as { message?: string; status?: number; details?: { code?: string } };
        results.push({
          ok: false,
          id: decision.id,
          error: httpError.message ?? "Decision failed",
          code: httpError.details?.code ?? (httpError.status === 404 ? "not_found" : httpError.status === 409 ? "version_conflict" : "decision_failed"),
        });
      }
    }
    return results;
  }

  return {
    get,
    list,
    create,
    startValidation: startPublicationValidation,
    approvePhase: approvePublicationPhase,
    authorizeSend: authorizePublicationSend,
    recordOutcome: recordPublicationOutcome,
    markContentChanged: markPublicationContentChanged,
    updateContent: updatePublicationContent,
    requestRework: requestPublicationRework,
    setScheduledDate,
    listDue,
    listAllDue,
    bulkCreate,
    bulkDecide,
  };
}

export type PublicationsService = ReturnType<typeof publicationsService>;

/**
 * Activation toggle (MON-1838): true only while the `publications` plugin
 * runs. The routes answer 404 and the due-wake scan skips its pass while
 * this is false, exactly as `activeSalesDesk` gates the sales routes.
 */
let active: symbol | null = null;

/** Whether the `publications` plugin is currently running. */
export function publicationsActive(): boolean {
  return active !== null;
}

/** Marks the plugin running until the returned function is called (its Cordis effect). */
export function activatePublications(): () => void {
  const activation = Symbol("publications");
  active = activation;
  return () => {
    if (active === activation) active = null;
  };
}

/**
 * Module specifier the Cordis loader must have imported to create the caller's
 * fiber for it to be trusted with `publicationsPort` (MON-1945, MON-1983,
 * MON-1984). This is `packages/microvac-publications`'s package name, the
 * same specifier `BUNDLED_PLUGINS`/`microvac.yml` use (`bundled-plugins.ts`,
 * `kernel/start.ts`), resolved through `resolveBundledPlugins()` to the real
 * `packages/microvac-publications/src/index.js`.
 */
const TRUSTED_PLUGIN_NAME = "@microvac/plugin-publications";

/**
 * The Cordis loader entry that caused `owner`'s fiber (or the nearest
 * ancestor fiber with one) to exist, if any — mirrors
 * `Loader.locate()` (`@deepseek-ai/cordis-plugin-loader` `index.ts`).
 *
 * `Fiber.entry` is written exactly once, by the loader's own
 * `internal/plugin` listener, from `fiber.parent[Entry.key]` — a marker only
 * `Entry`'s constructor ever sets, on the context it extends right before
 * importing `entry.options.name` and applying the result
 * (`Entry._init`, `config/entry.ts`). A plugin's own exported `name` (what
 * `owner.fiber.name` reports) never reaches this value: it is the specifier
 * the loader actually resolved and imported to produce this fiber, not
 * whatever the loaded module declares itself to be — unlike `fiber.name`,
 * the plugin itself cannot set it (MON-1949, MON-1983).
 *
 * A fiber created without the loader (a direct `ctx.plugin()` call, as every
 * non-loader caller in this port's tests is) has no entry anywhere in its
 * fiber chain and resolves to `undefined`: the in-process guarantee this
 * closes is that only a plugin the kernel's own Cordis loader imported from
 * the trusted specifier can activate or deactivate publications — not a
 * cryptographic guarantee of what `resolveBundledPlugins()` resolved that
 * specifier to on disk (documented, accepted limit, MON-1983).
 */
function loaderEntryName(owner: Context): string | undefined {
  let fiber = owner.fiber;
  for (;;) {
    if (fiber.entry) return fiber.entry.options.name;
    const parentFiber = fiber.parent.fiber;
    if (parentFiber === fiber) return undefined;
    fiber = parentFiber;
  }
}

/**
 * `Fiber.state` numeric value for `FiberState.LOADING` — "the plugin
 * callback is running" (MON-1949, `@deepseek-ai/cordis` `fiber.d.ts`).
 * `FiberState` is declared `const enum`, and this repo's `isolatedModules`
 * forbids importing a const enum as a value from another module, so the
 * number is inlined here instead of the symbolic name. It is pinned to the
 * exact `@deepseek-ai/cordis` version in `server/package.json`; bumping that
 * dependency must re-check `FiberState`'s declared order
 * (`PENDING=0, LOADING=1, ACTIVE=2, FAILED=3, DISPOSED=4, UNLOADING=5`)
 * before trusting this constant again.
 */
const FIBER_STATE_LOADING = 1;

/**
 * The `publicationsPort` factory `microvacPorts` declares (MON-1837). Any
 * plugin that injects `microvacPorts` can call `open("publicationsPort")`;
 * without an identity check here, that plugin would get the same
 * `activate()` capability as the real Publications plugin and could forge
 * activation or a stale deactivation for it (MON-1945). Refuse every caller
 * except the one plugin this port exists for.
 *
 * The identity check below is `loaderEntryName()`, not `owner.fiber.name`:
 * `Fiber.name` is copied straight from whatever the loaded plugin declares
 * itself to be, so it is self-asserted, not a provenance guarantee — an
 * impostor can simply declare itself `"@microvac/plugin-publications"` too
 * (MON-1949), including synchronously during its own startup, before the
 * loading-state check below can tell it apart from the real plugin booting
 * (MON-1983 reproduced this bypass). `loaderEntryName()` instead reads the
 * specifier the kernel's own Cordis loader actually imported to create the
 * caller's fiber, which the loaded module has no way to set for itself.
 */
export function publicationsPort(): (owner: Context) => { activate(): () => void } {
  return (owner) => {
    const entryName = loaderEntryName(owner);
    if (entryName !== TRUSTED_PLUGIN_NAME) {
      throw new Error(
        `Microvac port "publicationsPort" refused caller "${owner.fiber.name}" ` +
          `(Cordis loader entry "${entryName ?? "none"}"): only a plugin the loader ` +
          `resolved from "${TRUSTED_PLUGIN_NAME}" may open it`,
      );
    }
    return {
      activate(): () => void {
        if (owner.fiber.state !== FIBER_STATE_LOADING) {
          throw new Error(
            `Microvac port "publicationsPort" refused activation outside "${TRUSTED_PLUGIN_NAME}"'s own startup: its fiber is not loading`,
          );
        }
        return activatePublications();
      },
    };
  };
}
