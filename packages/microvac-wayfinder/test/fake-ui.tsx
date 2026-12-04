/**
 * Test stand-in for `@microvac/ui` (the page provides the real module at run
 * time; `vitest.config.ts` aliases it here). Same surface as
 * `src/microvac-ui.d.ts`, no behaviour.
 */
import type { ReactNode } from "react";

export const version = "1.4.0";
export function requireVersion() {}
export function useQuery() {
  return { data: undefined, error: null, isPending: true, refetch: async () => undefined };
}
export const api = {
  get: async () => undefined,
};
export function Badge({ children }: { children?: ReactNode }) {
  return <span data-badge="">{children}</span>;
}
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}
