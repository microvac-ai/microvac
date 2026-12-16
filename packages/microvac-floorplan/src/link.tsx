/**
 * Board links of the report pages (MON-1803). A plugin page renders inside
 * the host's router, so it uses Microvac UI's company-prefixed `Link` (a
 * plain click stays in the app, ctrl/middle click opens a tab) and reads the
 * report a route names from `useLocation`. The project toolbar slot renders
 * outside the router: it builds the board URL itself (`boardHref`).
 */
import { Link, useLocation } from "@microvac/ui";

/** The board URL of `path` (`/floorplan/...`) in the company whose prefix is `prefix`. */
export function boardHref(prefix: string | null | undefined, path: string): string {
  return prefix ? `/${prefix}${path}` : path;
}

/** The route of one report's full-screen page. */
export function reportRoute(reportId: string): string {
  return `/floorplan/reports/${encodeURIComponent(reportId)}`;
}

/** The report id the current route names (`/:companyPrefix/floorplan/reports/:reportId`), else null. */
export function useRouteReportId(): string | null {
  const match = /\/floorplan\/reports\/([^/?#]+)/.exec(useLocation().pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/** Opens a board page in a new tab. */
export function NewTabLink({ to, label, className }: { to: string; label: string; className?: string }) {
  return (
    <Link to={to} target="_blank" rel="noopener" aria-label={label} title={label} className={className}>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M9 2.5h4.5V7M13.5 2.5 7 9M6 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V10" />
      </svg>
    </Link>
  );
}
