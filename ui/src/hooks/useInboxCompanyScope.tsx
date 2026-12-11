import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { InboxMineSnapshot } from "@paperclipai/shared";
import { useCompany } from "../context/CompanyContext";
import { useLiveConnectedCompanyId } from "../context/LiveUpdatesProvider";
import { CompanyChip } from "../microvac/all-companies/CompanyChip";

/**
 * The companies one Inbox reads (ADR 0026). The company Inbox reads the
 * selected company. The All companies Inbox reads every accessible company
 * into the same listing: each source is read once per company under that
 * company's own query key, so caches, invalidations and live events stay
 * attributed to the company that owns each row.
 */
export interface InboxCompanyScope {
  companyIds: string[];
  multiCompany: boolean;
}

/** Where the All companies Inbox keeps its local view preferences, apart from every company's. */
export const ALL_COMPANIES_INBOX_PREFERENCE_SCOPE = "all-companies";

const InboxCompanyScopeContext = createContext<readonly string[] | null>(null);

export function InboxCompanyScopeProvider({ companyIds, children }: { companyIds: readonly string[]; children: ReactNode }) {
  return <InboxCompanyScopeContext.Provider value={companyIds}>{children}</InboxCompanyScopeContext.Provider>;
}

export function useInboxCompanyScope(selectedCompanyId: string | null | undefined): InboxCompanyScope {
  const scoped = useContext(InboxCompanyScopeContext);
  const scopedKey = scoped?.join(",") ?? null;
  return useMemo(
    () => scopedKey !== null
      ? { companyIds: scopedKey ? scopedKey.split(",") : [], multiCompany: true }
      : { companyIds: selectedCompanyId ? [selectedCompanyId] : [], multiCompany: false },
    [scopedKey, selectedCompanyId],
  );
}

/**
 * A path inside the company that owns an Inbox row. The company Inbox keeps
 * its relative paths; the All companies Inbox prefixes the owner's company.
 */
export function useInboxCompanyPath(): (companyId: string, path: string) => string {
  const scoped = useContext(InboxCompanyScopeContext);
  const { companies } = useCompany();
  return useCallback((companyId: string, path: string) => {
    if (!scoped) return path;
    const company = companies.find((candidate) => candidate.id === companyId);
    return company ? `/${company.issuePrefix}${path}` : path;
  }, [companies, scoped]);
}

/** The owner company of a row, shown only when the Inbox mixes companies. */
export function InboxRowCompanyChip({ companyId }: { companyId: string }) {
  const scoped = useContext(InboxCompanyScopeContext);
  const { companies } = useCompany();
  if (!scoped) return null;
  return <CompanyChip company={companies.find((company) => company.id === companyId)} />;
}

/** Refresh interval of a company with no live connection, in the All companies Inbox. */
export const ALL_COMPANIES_INBOX_POLL_MS = 30_000;

/**
 * Only the selected company has a live connection. Every other company of a
 * multi-company scope refreshes its own reads on an interval instead.
 */
export function useCompanyRefreshInterval(scope: InboxCompanyScope): (companyId: string) => number | false {
  const liveCompanyId = useLiveConnectedCompanyId();
  return useCallback(
    (companyId: string) => scope.multiCompany && companyId !== liveCompanyId ? ALL_COMPANIES_INBOX_POLL_MS : false,
    [liveCompanyId, scope.multiCompany],
  );
}

/** The Mine snapshots of several companies, as one snapshot. */
export function mergeInboxMineSnapshots(snapshots: InboxMineSnapshot[]): InboxMineSnapshot {
  if (snapshots.length === 1) return snapshots[0]!;
  const failureError = snapshots.find((snapshot) => snapshot.failureError)?.failureError;
  const contextError = snapshots.find((snapshot) => snapshot.contextError)?.contextError;
  return {
    userId: snapshots[0]!.userId,
    issues: snapshots.flatMap((snapshot) => snapshot.issues),
    contextIssues: snapshots.flatMap((snapshot) => snapshot.contextIssues),
    failureRuns: snapshots.flatMap((snapshot) => snapshot.failureRuns),
    failureIssueIds: snapshots.flatMap((snapshot) => snapshot.failureIssueIds),
    ...(failureError ? { failureError } : {}),
    ...(contextError ? { contextError } : {}),
  };
}
