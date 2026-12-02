import { Context, Service } from "@deepseek-ai/cordis";
import type { Db } from "@paperclipai/db";
import { BLOCK_REASON_ANY, type IssueBlockReason, type IssueBlockReasonDetail } from "@paperclipai/shared";

declare module "@deepseek-ai/cordis" {
  interface Context {
    blockReasons: BlockReasonRegistry;
  }
}

/** Issue statuses that never carry a block reason. */
export const CLOSED_ISSUE_STATUSES = ["done", "cancelled"] as const;

/** Nesting depth past which `blocked_by_child`-like recursion stops. */
export const MAX_BLOCK_REASON_DEPTH = 8;

/** The fields of an issue a detector receives. */
export interface BlockReasonSubject {
  id: string;
  status: string;
  parentId: string | null;
  identifier?: string | null;
  title?: string | null;
}

/** What a detector may use besides the issues it is asked about. */
export interface BlockReasonScope {
  db: Db;
  companyId: string;
  /** Every reason of `issues` (open ones only), highest priority first, computed by the whole registry. */
  reasonsFor(issues: BlockReasonSubject[]): Promise<Map<string, IssueBlockReason[]>>;
  /** Open issues of the company that have at least one reason other than `exceptReasonId`. */
  candidateIds(exceptReasonId: string): Promise<Set<string>>;
}

/** A block reason a plugin registers. */
export interface BlockReasonDefinition {
  /** Stable id (see `BLOCK_REASON_ID_PATTERN`). */
  id: string;
  /** English label; the UI translates known ids. */
  label: string;
  /** Lower comes first when an issue has several reasons. */
  priority: number;
  /** For a batch of open issues, returns the ones that have this reason, with an optional detail. One query per batch, not per issue. */
  detect(issues: BlockReasonSubject[], scope: BlockReasonScope): Promise<Map<string, IssueBlockReasonDetail | null>>;
  /** Ids of every open issue of `scope.companyId` that has this reason; used by the list filter. */
  candidates(scope: BlockReasonScope): Promise<Iterable<string>>;
}

export interface BlockReasonRequest {
  db: Db;
  companyId: string;
}

let activeRegistry: BlockReasonRegistry | null = null;

function isOpen(issue: BlockReasonSubject): boolean {
  return !(CLOSED_ISSUE_STATUSES as readonly string[]).includes(issue.status);
}

/**
 * Kernel service holding the open block reason registry. A reason belongs to
 * the plugin that registered it and disappears when that plugin stops.
 */
export class BlockReasonRegistry extends Service {
  private readonly definitions = new Map<string, BlockReasonDefinition>();

  constructor(ctx: Context) {
    super(ctx, "blockReasons");
    ctx.effect(() => {
      activeRegistry = this;
      return () => {
        if (activeRegistry === this) activeRegistry = null;
        this.definitions.clear();
      };
    }, "microvac/block-reasons");
  }

  /** Registers a reason for the calling plugin; returns a function that removes it. */
  register(definition: BlockReasonDefinition): () => void {
    const dispose = this.ctx.effect(() => {
      if (this.definitions.has(definition.id)) throw new Error(`Block reason "${definition.id}" is already registered`);
      this.definitions.set(definition.id, definition);
      return () => {
        if (this.definitions.get(definition.id) === definition) this.definitions.delete(definition.id);
      };
    }, `block-reasons/${definition.id}`);
    return () => void dispose();
  }

  /** Registered reasons, highest priority first. */
  list(): BlockReasonDefinition[] {
    return [...this.definitions.values()].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  }

  /** Every reason of each open issue, highest priority first. Issues without a reason are absent. */
  compute(issues: BlockReasonSubject[], request: BlockReasonRequest): Promise<Map<string, IssueBlockReason[]>> {
    return this.computeAt(issues, request, 0);
  }

  /** Open issues that have at least one of `reasonIds` (`*`: any registered reason). Unknown ids match nothing. */
  candidates(reasonIds: readonly string[], request: BlockReasonRequest): Promise<Set<string>> {
    const ids = reasonIds.includes(BLOCK_REASON_ANY) ? this.list().map((definition) => definition.id) : reasonIds;
    return this.candidatesAt(ids, request, 0);
  }

  private scope(request: BlockReasonRequest, depth: number): BlockReasonScope {
    return {
      db: request.db,
      companyId: request.companyId,
      reasonsFor: (issues) =>
        depth >= MAX_BLOCK_REASON_DEPTH ? Promise.resolve(new Map()) : this.computeAt(issues, request, depth + 1),
      candidateIds: async (exceptReasonId) =>
        depth >= MAX_BLOCK_REASON_DEPTH
          ? new Set()
          : this.candidatesAt(
              this.list().map((definition) => definition.id).filter((id) => id !== exceptReasonId),
              request,
              depth + 1,
            ),
    };
  }

  private async candidatesAt(reasonIds: readonly string[], request: BlockReasonRequest, depth: number): Promise<Set<string>> {
    const result = new Set<string>();
    for (const id of reasonIds) {
      const definition = this.definitions.get(id);
      if (!definition) continue;
      for (const issueId of await definition.candidates(this.scope(request, depth))) result.add(issueId);
    }
    return result;
  }

  private async computeAt(
    issues: BlockReasonSubject[],
    request: BlockReasonRequest,
    depth: number,
  ): Promise<Map<string, IssueBlockReason[]>> {
    const open = issues.filter(isOpen);
    const result = new Map<string, IssueBlockReason[]>();
    if (open.length === 0) return result;
    const scope = this.scope(request, depth);
    for (const definition of this.list()) {
      const found = await definition.detect(open, scope);
      for (const issue of open) {
        if (!found.has(issue.id)) continue;
        const detail = found.get(issue.id) ?? null;
        const reasons = result.get(issue.id) ?? [];
        reasons.push({ id: definition.id, label: definition.label, priority: definition.priority, ...(detail ? { detail } : {}) });
        result.set(issue.id, reasons);
      }
    }
    return result;
  }
}

/**
 * Hook point for upstream code: the reasons of `issues`, or null when no
 * kernel is running (tests and scripts that import server modules directly).
 */
export function computeBlockReasons(
  request: BlockReasonRequest,
  issues: BlockReasonSubject[],
): Promise<Map<string, IssueBlockReason[]>> | null {
  return activeRegistry ? activeRegistry.compute(issues, request) : null;
}

export interface WithBlockReasonsOptions {
  /** Ids among `ids` the reader may see; a detail pointing at another issue keeps only its reason id. */
  readableIssueIds?: (ids: string[]) => Promise<Set<string>>;
}

/** Strips the issue a detail points at (keeping the reason found there) unless the reader may see it. */
export async function redactBlockReasons(
  reasons: (IssueBlockReason | null)[],
  readableIssueIds: (ids: string[]) => Promise<Set<string>>,
): Promise<(IssueBlockReason | null)[]> {
  const pointed = [...new Set(reasons.flatMap((reason) => (reason?.detail?.issueId ? [reason.detail.issueId] : [])))];
  if (pointed.length === 0) return reasons;
  const readable = await readableIssueIds(pointed);
  return reasons.map((reason) => {
    const issueId = reason?.detail?.issueId;
    if (!reason || !issueId || readable.has(issueId)) return reason;
    return { ...reason, detail: reason.detail?.reasonId ? { reasonId: reason.detail.reasonId } : null };
  });
}

/**
 * Adds `blockReason` (the highest-priority reason, or null) to each issue.
 * Returns the rows unchanged when no kernel is running.
 */
export async function withBlockReasons<T extends BlockReasonSubject>(
  request: BlockReasonRequest,
  rows: T[],
  options: WithBlockReasonsOptions = {},
): Promise<(T & { blockReason?: IssueBlockReason | null })[]> {
  const computed = computeBlockReasons(request, rows);
  if (!computed) return rows;
  const reasons = await computed;
  let top = rows.map((row) => reasons.get(row.id)?.[0] ?? null);
  if (options.readableIssueIds) top = await redactBlockReasons(top, options.readableIssueIds);
  return rows.map((row, index) => ({ ...row, blockReason: top[index] }));
}

/** Open issues with one of `reasonIds`, or an empty list when no kernel is running. */
export async function blockReasonCandidateIds(request: BlockReasonRequest, reasonIds: readonly string[]): Promise<string[]> {
  return activeRegistry ? [...(await activeRegistry.candidates(reasonIds, request))] : [];
}

/** The list filter: open issues with one of `reasonIds`, narrowed to `issueIds` when the request already filters by id. */
export async function blockReasonIssueIds(
  request: BlockReasonRequest,
  reasonIds: readonly string[],
  issueIds: string[] | undefined,
): Promise<string[]> {
  const candidates = await blockReasonCandidateIds(request, reasonIds);
  if (!issueIds) return candidates;
  const allowed = new Set(issueIds);
  return candidates.filter((id) => allowed.has(id));
}

export { BLOCK_REASON_QUERY_PARAM, parseBlockReasonQuery } from "@paperclipai/shared";

/** Registered reason ids, highest priority first, or null when no kernel is running. */
export function listBlockReasonIds(): string[] | null {
  return activeRegistry ? activeRegistry.list().map((definition) => definition.id) : null;
}
