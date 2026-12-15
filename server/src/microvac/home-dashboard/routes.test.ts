import { describe, expect, it } from "vitest";
import type { Db } from "@paperclipai/db";
import { homeDashboardRoutes } from "./routes.js";

// MON-1636 follow-up: the home aggregation used to answer on
// `/companies/:companyId/dashboard`, the same path as the classic
// `dashboardRoutes`. Being mounted first, it shadowed the classic summary and
// crashed the classic Dashboard page (`budgets.activeIncidents` of undefined),
// the all-companies Dashboard and `microvac dashboard` in the CLI.
function registeredRoutes(): string[] {
  const router = homeDashboardRoutes({} as Db) as unknown as {
    stack: { route?: { path: string; methods: Record<string, boolean> } }[];
  };
  return router.stack.flatMap((layer) =>
    layer.route ? Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route!.path}`) : [],
  );
}

describe("home dashboard routes", () => {
  it("serve the home aggregation on its own path", () => {
    expect(registeredRoutes()).toEqual([
      "GET /companies/:companyId/home-dashboard",
      "PUT /companies/:companyId/home-dashboard/visit",
    ]);
  });

  it("never claim the classic dashboard path", () => {
    expect(registeredRoutes().some((route) => route.endsWith("/companies/:companyId/dashboard"))).toBe(false);
  });
});
