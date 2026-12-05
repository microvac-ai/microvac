import { t as T } from "@/i18n";
import { useEffect } from "react";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { NewAgentSetup } from "../components/new-agent/NewAgentSetup";

export function NewAgent() {
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.NewAgent.agents"), href: "/agents" },
      { label: T("pages.NewAgent.newAgent") },
    ]);
  }, [setBreadcrumbs]);
  return <NewAgentSetup />;
}
