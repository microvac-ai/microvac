/**
 * Test stand-in for `@microvac/ui` (the page provides the real module at run
 * time; `vitest.config.ts` aliases it here). Same surface as
 * `src/microvac-ui.d.ts`, no behaviour.
 */
import type { ReactNode } from "react";

export const version = "1.2.0";
export function requireVersion() {}
export function useQuery() {
  return { data: undefined, error: null, isPending: true, refetch: async () => undefined };
}
export function useQueryClient() {
  return { invalidateQueries: async () => {} };
}
export function useSelectedCompany() {
  return { companyId: null, company: null };
}
export function useToast() {
  return () => {};
}
export const api = {
  get: async () => undefined,
  put: async () => undefined,
};
const Passthrough = ({ children }: { children?: ReactNode }) => <>{children}</>;
export const Button = Passthrough;
export const Input = Passthrough;
export const Checkbox = Passthrough;
export const Label = Passthrough;
export function cn(...classes: unknown[]) {
  return classes.filter(Boolean).join(" ");
}
