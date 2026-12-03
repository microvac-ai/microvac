// Microvac hook point (ADR 0012): Microvac publishes the server package as
// `@microvac/server` (scripts/microvac/rename-packages.mjs), so an installed
// server's package.json carries that name. Checks that identify the public
// server package by name accept both the upstream and the Microvac name.

export const SERVER_PACKAGE_NAMES: readonly string[] = ["@paperclipai/server", "@microvac/server"];

/** Whether a package.json `name` identifies the public server package. */
export function isServerPackageName(name: unknown): boolean {
  return typeof name === "string" && SERVER_PACKAGE_NAMES.includes(name);
}
