/**
 * Ordering and paging of rows read from several companies (ADR 0026).
 *
 * Each company returns its first `offset + limit + 1` rows in the requested
 * order; merging those lists and cutting the window gives exactly the rows a
 * single list of every company would have, so pages never skip or repeat.
 */

export type SortDir = "asc" | "desc";

type Row = { id: string };

/** Orders rows by an ISO timestamp, then by id so equal times stay stable. */
export function compareByTime<T extends Row>(field: keyof T, dir: SortDir): (a: T, b: T) => number {
  const sign = dir === "asc" ? 1 : -1;
  return (a, b) => {
    const left = Date.parse(String(a[field] ?? "")) || 0;
    const right = Date.parse(String(b[field] ?? "")) || 0;
    if (left !== right) return (left - right) * sign;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
}

export interface MergedPage<T> {
  items: T[];
  /** Offset of the next page, or `null` when this page is the last. */
  nextOffset: number | null;
}

export function mergePage<T>(lists: readonly (readonly T[])[], compare: (a: T, b: T) => number, offset: number, limit: number): MergedPage<T> {
  const merged = lists.flat().sort(compare);
  const items = merged.slice(offset, offset + limit);
  return { items, nextOffset: merged.length > offset + limit ? offset + limit : null };
}

/** Keeps the first row of each id, in list order. */
export function uniqueById<T extends Row>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
}
