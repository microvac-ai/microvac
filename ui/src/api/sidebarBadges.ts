import type { SidebarBadges } from "@paperclipai/shared";
import { api } from "./client";

export const sidebarBadgesApi = {
  get: (companyId: string) => api.get<SidebarBadges>(`/companies/${companyId}/sidebar-badges`),
  /** All companies mode (ADR 0026): one sum across every accessible company. */
  getAllCompanies: () => api.get<SidebarBadges>("/microvac/all-companies/sidebar-badges"),
};
