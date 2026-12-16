import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import type { Company } from "@paperclipai/shared";
import {
  classifyAllCompaniesRoute,
  companyPathSegments,
  isAllCompaniesPrefix,
  resolveCompanyRouteInAllMode,
  useAllCompaniesMode,
  writeAllCompaniesMode,
} from "./mode";
import {
  AllCompaniesDashboardPage,
  AllCompaniesDecisionsPage,
  AllCompaniesBlockedPage,
  AllCompaniesGoalsPage,
  AllCompaniesInboxPage,
  AllCompaniesTasksRoute,
  AllCompaniesItemBanner,
  AllCompaniesPickCompanyPage,
} from "./pages";
import { PageSlot } from "@/microvac/pages/PageSlot";

/**
 * The board outlet of the company layout, with the All companies mode
 * (ADR 0026). Under `/ALL-COMPANIES/...` it renders the mixed pages, or the
 * company picker for a company-only page. On a company URL it renders the
 * upstream page, and keeps the mode coherent while the mode is on.
 */
export function MicrovacCompanyOutlet({ companyPrefix, matchedCompany }: { companyPrefix: string | undefined; matchedCompany: Company | null }) {
  const location = useLocation();
  const allMode = useAllCompaniesMode();
  const underToken = isAllCompaniesPrefix(companyPrefix);
  const segments = companyPathSegments(location.pathname);
  const inMode = matchedCompany && allMode
    ? resolveCompanyRouteInAllMode(segments, location.search, { coldLoad: location.key === "default" })
    : null;

  const leaveMode = Boolean(inMode && "leaveMode" in inMode);

  useEffect(() => {
    if (underToken) writeAllCompaniesMode(true);
    else if (leaveMode) writeAllCompaniesMode(false);
  }, [underToken, leaveMode]);

  if (underToken) {
    switch (classifyAllCompaniesRoute(segments)) {
      case "dashboard": return <AllCompaniesDashboardPage />;
      // Microvac: the All companies macro overview is a page plugin
      // (MON-1843, ADR 0040), enabled by default; its page slot's fallback
      // is the All companies Dashboard, so the route keeps working either way.
      case "home": return <PageSlot slot="home-all-companies" fallback={<AllCompaniesDashboardPage />} />;
      case "inbox": return <AllCompaniesInboxPage />;
      case "issues": return <AllCompaniesTasksRoute />;
      case "decisions": return <AllCompaniesDecisionsPage />;
      case "blocked": return <AllCompaniesBlockedPage />;
      case "goals": return <AllCompaniesGoalsPage />;
      // The upstream item page resolves the item and moves to its company URL.
      case "item": return <Outlet />;
      default: return <AllCompaniesPickCompanyPage segments={segments} search={location.search} />;
    }
  }
  if (inMode && "redirectTo" in inMode) return <Navigate to={inMode.redirectTo} replace />;
  if (inMode && "item" in inMode) {
    return (
      <>
        <AllCompaniesItemBanner company={matchedCompany} />
        <Outlet />
      </>
    );
  }
  return <Outlet />;
}
