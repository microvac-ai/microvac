import { useCallback } from "react";
import { useQueries, type QueryKey, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";

/**
 * One read per company, seen as one read. Each company keeps its own query
 * key, so its cache, invalidations and live events stay its own.
 */
export interface CompanyReadFailure {
  companyId: string;
  error: Error;
}

/**
 * Several company reads seen as one read. With one company it is that read.
 * With several, the rows of the companies that answered are the data; a
 * company that failed or refused is listed in `failures` and does not hide
 * the others, so `error` is set only when no company answered.
 */
export interface CompanyRead<T> {
  data: T | undefined;
  isLoading: boolean;
  error: Error | null;
  failures: CompanyReadFailure[];
  /** Companies whose read holds data. */
  answeredCompanyIds: string[];
  failureCount: number;
  failureReason: Error | null;
  dataUpdatedAt: number;
  isPlaceholderData: boolean;
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  refetch: () => Promise<unknown>;
}

export function mergeCompanyReads<TItem, TData>(
  companyIds: readonly string[],
  results: readonly UseQueryResult<TItem, Error>[],
  merge: (answers: TItem[]) => TData,
): CompanyRead<TData> {
  const answers: TItem[] = [];
  const answeredCompanyIds: string[] = [];
  const failures: CompanyReadFailure[] = [];
  let failureCount = 0;
  let dataUpdatedAt = 0;
  results.forEach((result, index) => {
    if (result.data !== undefined) {
      answers.push(result.data);
      answeredCompanyIds.push(companyIds[index]!);
    }
    if (result.error) failures.push({ companyId: companyIds[index]!, error: result.error });
    failureCount = Math.max(failureCount, result.failureCount);
    dataUpdatedAt = Math.max(dataUpdatedAt, result.dataUpdatedAt);
  });
  const single = results.length === 1 ? results[0]! : null;
  const data = answers.length > 0 ? merge(answers) : undefined;
  const error = single ? single.error : data === undefined ? failures[0]?.error ?? null : null;
  const failureReason = single
    ? single.failureReason
    : data === undefined ? results.find((result) => result.failureReason)?.failureReason ?? null : null;
  return {
    data,
    isLoading: results.some((result) => result.isLoading),
    error,
    failures,
    answeredCompanyIds,
    failureCount,
    failureReason,
    dataUpdatedAt,
    isPlaceholderData: results.some((result) => result.isPlaceholderData),
    status: data !== undefined ? "success" : error ? "error" : "pending",
    fetchStatus: results.some((result) => result.fetchStatus === "fetching") ? "fetching"
      : results.some((result) => result.fetchStatus === "paused") ? "paused" : "idle",
    refetch: () => Promise.all(results.map((result) => result.refetch())),
  };
}

function concatLists<T>(answers: T[][]): T[] {
  return answers.length === 1 ? answers[0]! : answers.flat();
}

/** One read per company of the scope, merged by `merge`. `merge` must be stable. */
export function useCompanyQueries<TItem, TData>(
  companyIds: readonly string[],
  build: (companyId: string) => UseQueryOptions<TItem, Error, TItem, QueryKey>,
  merge: (answers: TItem[]) => TData,
): CompanyRead<TData> {
  const combine = useCallback(
    (results: UseQueryResult<TItem, Error>[]) => mergeCompanyReads(companyIds, results, merge),
    [companyIds, merge],
  );
  return useQueries({ queries: companyIds.map(build), combine });
}

/** One list read per company of the scope, merged into one list. */
export function useCompanyListQueries<T>(
  companyIds: readonly string[],
  build: (companyId: string) => UseQueryOptions<T[], Error, T[], QueryKey>,
): CompanyRead<T[]> {
  return useCompanyQueries<T[], T[]>(companyIds, build, concatLists);
}

/** Ids grouped by the company that owns them, one entry per company of the scope. */
export function groupIdsByCompany<T>(
  companyIds: readonly string[],
  items: Iterable<T>,
  read: (item: T) => { id: string | null | undefined; companyId: string | null | undefined },
): Map<string, string[]> {
  const grouped = new Map<string, Set<string>>(companyIds.map((companyId) => [companyId, new Set<string>()]));
  const onlyCompanyId = companyIds.length === 1 ? companyIds[0]! : null;
  for (const item of items) {
    const { id, companyId } = read(item);
    if (!id) continue;
    // A single-company scope owns every id it reads, as it always has.
    const owner = onlyCompanyId ?? companyId;
    if (owner) grouped.get(owner)?.add(id);
  }
  return new Map([...grouped].map(([companyId, ids]) => [companyId, [...ids].sort()]));
}
