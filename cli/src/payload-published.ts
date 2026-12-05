// Microvac hook point (ADR 0012): refuse to start an update whose payload is
// not fully downloadable yet. While a release is still publishing (or after
// it failed half-way), `@microvac/cli@X` can resolve while the workspace
// packages it pins (`@microvac/server@X`, ...) do not. Installing then fails
// after the pre-update backup and leaves the operator retrying blind.

import type { CommandRunner } from "./commands/install.js";

export type PublishedCheckOptions = { packageName: string; npmScope: string; registry: string };

/** `name@version` of every workspace package the CLI pins at exactly `version`. */
export function pinnedWorkspacePackages(dependencies: unknown, version: string, npmScope: string): string[] {
  if (!dependencies || typeof dependencies !== "object" || Array.isArray(dependencies)) return [];
  const pinned = new Set<string>();
  for (const [name, spec] of Object.entries(dependencies as Record<string, unknown>)) {
    if (typeof spec !== "string") continue;
    const alias = /^npm:(@[^/]+\/[^@]+)@(.+)$/.exec(spec);
    if (alias && alias[2] === version && alias[1].startsWith(`${npmScope}/`)) pinned.add(`${alias[1]}@${version}`);
    else if (name.startsWith(`${npmScope}/`) && spec === version) pinned.add(`${name}@${version}`);
  }
  return [...pinned].sort();
}

async function npmView(runCommand: CommandRunner, spec: string, field: string, registry: string): Promise<unknown> {
  const result = await runCommand("npm", ["view", spec, field, "--json", `--registry=${registry}`], { maxBuffer: 1024 * 1024 });
  const text = result.stdout.trim();
  return text ? JSON.parse(text) : undefined;
}

export async function assertPayloadPublished(version: string, runCommand: CommandRunner, options: PublishedCheckOptions): Promise<void> {
  let dependencies: unknown;
  try {
    dependencies = await npmView(runCommand, `${options.packageName}@${version}`, "dependencies", options.registry);
  } catch {
    return; // The version itself was just resolved; an unreadable manifest is left to the install.
  }
  const missing: string[] = [];
  for (const spec of pinnedWorkspacePackages(dependencies, version, options.npmScope)) {
    try {
      const found = await npmView(runCommand, spec, "version", options.registry);
      if (found !== version) missing.push(spec);
    } catch {
      missing.push(spec);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(", ")} cannot be downloaded from npm yet: the release is still publishing or failed. `
      + "Retry once the release workflow has finished. Nothing was changed.",
    );
  }
}
