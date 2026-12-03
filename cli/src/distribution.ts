// Microvac hook point (ADR 0012): the names the managed install and update
// commands use on npm and on disk. The source keeps the upstream names
// (`paperclipai`, `@paperclipai/*`, `canary`); the published CLI is renamed
// `@microvac/cli` with the bin `microvac` (scripts/microvac/rename-packages.mjs)
// and its Beta channel is the npm dist-tag `beta`. The running CLI's own
// package name selects the distribution, so a source checkout behaves like
// upstream and a published Microvac CLI installs and updates Microvac.

import { createRequire } from "node:module";

export type Distribution = {
  /** npm package holding the CLI. */
  packageName: string;
  /** Command on PATH and name of the managed shim in ~/.local/bin. */
  binName: string;
  /** npm scope of the CLI's workspace dependencies. */
  npmScope: string;
  /** Product name shown to the operator. */
  productName: string;
  /** npm dist-tag of the upstream `canary` channel. */
  prereleaseDistTag: string;
  /** Operator-facing name of the upstream `canary` channel. */
  prereleaseLabel: string;
  /** Whether `install --ref` (GitHub source payloads) is supported. */
  gitInstalls: boolean;
  /** Unit name stem of the systemd service (`<stem>.service`, `<stem>-<instance>.service`). */
  serviceStem: string;
  /** Extra names of the default instance unit (systemd `Alias=`). */
  serviceAliases: string[];
  /** systemd `Description=` prefix of the service unit. */
  serviceDescription: string;
  /**
   * systemd `KillMode=` of the service unit. Both values send SIGTERM to the
   * server alone; `mixed` then SIGKILLs every process left in the unit's
   * cgroup, which kills the detached agent runs a hot restart should adopt.
   */
  serviceKillMode: "mixed" | "process";
};

export const UPSTREAM_DISTRIBUTION: Distribution = {
  packageName: "paperclipai",
  binName: "paperclipai",
  npmScope: "@paperclipai",
  productName: "Paperclip",
  prereleaseDistTag: "canary",
  prereleaseLabel: "canary",
  gitInstalls: true,
  serviceStem: "paperclipai",
  serviceAliases: [],
  serviceDescription: "Paperclip AI",
  serviceKillMode: "mixed",
};

export const MICROVAC_DISTRIBUTION: Distribution = {
  packageName: "@microvac/cli",
  binName: "microvac",
  npmScope: "@microvac",
  productName: "Microvac",
  prereleaseDistTag: "beta",
  prereleaseLabel: "beta",
  // A source payload is built from the upstream-named workspace: its CLI is
  // `paperclipai`, not `@microvac/cli`, so the managed shim would not find it.
  gitInstalls: false,
  serviceStem: "microvac",
  // Keeps `systemctl --user ... paperclipai.service` (upstream docs, scripts) working.
  serviceAliases: ["paperclipai.service"],
  serviceDescription: "Microvac",
  // Run adoption (ADR 0012, decision of 2026-12-03): the server stops its
  // embedded PostgreSQL and drains runs itself on a plain stop, so nothing
  // needs the final cgroup SIGKILL; without it, agent runs outlive a restart.
  serviceKillMode: "process",
};

/** Names of the public server package: upstream, and as published by Microvac. */
export const SERVER_PACKAGE_NAMES: readonly string[] = ["@paperclipai/server", "@microvac/server"];

/** Whether a package.json `name` identifies the public server package. */
export function isServerPackageName(name: unknown): boolean {
  return typeof name === "string" && SERVER_PACKAGE_NAMES.includes(name);
}

export function distributionForPackage(packageName: string | undefined): Distribution {
  return packageName === MICROVAC_DISTRIBUTION.packageName ? MICROVAC_DISTRIBUTION : UPSTREAM_DISTRIBUTION;
}

function readOwnPackageName(): string | undefined {
  try {
    return (createRequire(import.meta.url)("../package.json") as { name?: string }).name;
  } catch {
    return undefined;
  }
}

export const distribution: Distribution = distributionForPackage(readOwnPackageName());

/** Maps the `--beta` flag onto the upstream `--canary` channel option. */
export function withBetaAlias<T extends { canary?: boolean; beta?: boolean }>(options: T): Omit<T, "beta"> {
  const { beta, ...rest } = options;
  return beta ? { ...rest, canary: true } : rest;
}

/** npm dist-tag for an install spec: channel names map to tags, versions pass through. */
export function distTagForSpec(spec: string, dist: Distribution = distribution): string {
  return spec === "canary" ? dist.prereleaseDistTag : spec;
}
