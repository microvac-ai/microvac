import { and, eq, gte, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { issues, type Db } from "@paperclipai/db";
import { issueReadSqlCondition, type AuthorizationActor } from "../../services/authorization.js";

export interface RootTask {
  id: string;
  originKind: string;
}

/** The root of a task, without a check of rights: only for the core itself. */
export async function findRoot(db: Db, companyId: string, taskId: string): Promise<RootTask | null> {
  // `union` drops a row it already has, so a cycle of parents ends.
  const rows = await db.execute<{ id: string; origin_kind: string }>(sql`
    with recursive line as (
      select id, parent_id, origin_kind from issues where id = ${taskId} and company_id = ${companyId}
      union
      select parent.id, parent.parent_id, parent.origin_kind from issues parent join line on parent.id = line.parent_id
      where parent.company_id = ${companyId}
    )
    select id, origin_kind from line where parent_id is null`);
  const root = Array.from(rows)[0];
  return root ? { id: root.id, originKind: root.origin_kind } : null;
}

const TASK_COLUMNS = {
  id: issues.id,
  parentId: issues.parentId,
  identifier: issues.identifier,
  title: issues.title,
  status: issues.status,
  originKind: issues.originKind,
  updatedAt: issues.updatedAt,
};

const isOpen = notInArray(issues.status, ["done", "cancelled"]);

/** The tasks of one company, limited to what the caller of a plugin route can read (ADR 0048). */
export function taskReader(db: Db, companyId: string, actor: AuthorizationActor) {
  /** Keeps the tasks the caller can read. */
  async function readable(taskIds: string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const rows = await db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, taskIds), await issueReadSqlCondition(db, actor)));
    return rows.map(({ id }) => id);
  }

  /** Tasks on the board that the caller can read and that match `condition`. */
  async function onBoard(condition: SQL | undefined) {
    return db
      .select(TASK_COLUMNS)
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.scope, "board"), isNull(issues.hiddenAt), condition, await issueReadSqlCondition(db, actor)));
  }

  /** The ids of the given root tasks and of every task below them, as a subquery. */
  const treeOf = (rootIds: string[]) => sql`(
        with recursive tree as (
          select id from issues where company_id = ${companyId} and ${inArray(sql`id`, rootIds)}
          union
          select child.id from issues child join tree on child.parent_id = tree.id where child.company_id = ${companyId}
        )
        select id from tree)`;

  /** The root of each task that the caller can read, keyed by task. */
  async function rootsOf(taskIds: string[]): Promise<Record<string, string>> {
    const ids = await readable(taskIds);
    if (ids.length === 0) return {};
    const rows = await db.execute<{ task_id: string; id: string }>(sql`
        with recursive line as (
          select id as task_id, id, parent_id from issues where company_id = ${companyId} and ${inArray(sql`id`, ids)}
          union
          select line.task_id, parent.id, parent.parent_id from issues parent join line on parent.id = line.parent_id
          where parent.company_id = ${companyId}
        )
        select task_id, id from line where parent_id is null`);
    return Object.fromEntries(Array.from(rows, (row) => [row.task_id, row.id]));
  }

  return {
    readable,
    rootsOf,
    /** Root tasks: those still open, those that changed since `since`, and those in `ids`. */
    roots({ since, ids }: { since: Date; ids: string[] }) {
      const wanted = [isOpen, gte(issues.updatedAt, since)];
      if (ids.length > 0) wanted.push(inArray(issues.id, ids));
      return onBoard(and(isNull(issues.parentId), or(...wanted)));
    },
    /** The given root tasks and every task below them. */
    async trees(rootIds: string[]) {
      if (rootIds.length === 0) return [];
      return onBoard(sql`${issues.id} in ${treeOf(rootIds)}`);
    },
    /** How many tasks are open in the tree of each given root, the root included; a root without one is absent. */
    async openCounts(rootIds: string[]): Promise<Record<string, number>> {
      if (rootIds.length === 0) return {};
      const open = await onBoard(and(isOpen, sql`${issues.id} in ${treeOf(rootIds)}`));
      const counts: Record<string, number> = {};
      for (const rootId of Object.values(await rootsOf(open.map(({ id }) => id)))) counts[rootId] = (counts[rootId] ?? 0) + 1;
      return counts;
    },
    /** The root of a task: the task itself when it has no parent. Null when the caller cannot read the task. */
    async rootOf(taskId: string): Promise<string | null> {
      if ((await readable([taskId])).length === 0) return null;
      return (await findRoot(db, companyId, taskId))?.id ?? null;
    },
  };
}

export type TaskReader = ReturnType<typeof taskReader>;
