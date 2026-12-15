// Microvac core updates (ADR 0012): what the server reads of the managed
// install. The CLI owns the install store; the server only reads its manifest
// and starts the CLI to change it.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MicrovacInstallMode, MicrovacUpdateChannel } from "@paperclipai/shared";

/** CLI package names, newest first: the Microvac name, then the upstream one. */
const CLI_PACKAGE_NAMES = ["@microvac/cli", "paperclipai"] as const;

export interface ManagedInstallManifest {
  version: string;
  /** CLI channel: `latest` (Stable), `canary` (Beta) or `pinned`. */
  channel: string;
  payloadPath: string;
  /** When the active payload was installed, ISO. */
  installedAt?: string | null;
  previous: Array<{ version: string; payloadPath: string }>;
}

export interface ManagedInstallLayout {
  /** `<paperclip home>/cli`. */
  cliRoot: string;
  manifestPath: string;
  installsPath: string;
  currentPath: string;
}

export function managedInstallLayout(paperclipHome: string): ManagedInstallLayout {
  const cliRoot = path.join(paperclipHome, "cli");
  return {
    cliRoot,
    manifestPath: path.join(cliRoot, "install.json"),
    installsPath: path.join(cliRoot, "installs"),
    currentPath: path.join(cliRoot, "current"),
  };
}

export function readManagedInstallManifest(layout: ManagedInstallLayout): ManagedInstallManifest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(layout.manifestPath, "utf8"));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.version !== "string" || typeof record.payloadPath !== "string") return null;
  const previous = Array.isArray(record.previous)
    ? record.previous.flatMap((entry) => {
        const item = entry as Record<string, unknown> | null;
        return item && typeof item.version === "string" && typeof item.payloadPath === "string"
          ? [{ version: item.version, payloadPath: item.payloadPath }]
          : [];
      })
    : [];
  return {
    version: record.version,
    channel: typeof record.channel === "string" ? record.channel : "pinned",
    payloadPath: record.payloadPath,
    installedAt: typeof record.installedAt === "string" ? record.installedAt : null,
    previous,
  };
}

function realpathOrSelf(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** Managed when this server file sits inside a payload of the install store. */
export function detectInstallMode(layout: ManagedInstallLayout, serverFile = fileURLToPath(import.meta.url)): MicrovacInstallMode {
  if (!fs.existsSync(layout.manifestPath)) return "source";
  const installs = realpathOrSelf(layout.installsPath) + path.sep;
  return realpathOrSelf(serverFile).startsWith(installs) ? "managed" : "source";
}

/** The channel offered to the admin; a pinned install follows the kind of its version. */
export function channelOfManifest(manifest: ManagedInstallManifest): MicrovacUpdateChannel {
  if (manifest.channel === "canary") return "beta";
  if (manifest.channel === "latest") return "stable";
  return manifest.version.includes("-") ? "beta" : "stable";
}

/** The entry point of the active CLI, run with the server's own node. */
export function resolveCliEntry(layout: ManagedInstallLayout): string | null {
  for (const name of CLI_PACKAGE_NAMES) {
    const entry = path.join(layout.currentPath, "node_modules", ...name.split("/"), "dist", "index.js");
    if (fs.existsSync(entry)) return entry;
  }
  return null;
}

export const MANUAL_UPDATE_PROCEDURE = [
  "This instance does not run from a managed install, so it cannot update itself.",
  "Source checkout: `git pull`, `pnpm install`, `pnpm build`, then restart the server.",
  "Or move to the managed install: `npx @microvac/cli install`, then `microvac service install`.",
].join("\n");
