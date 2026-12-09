import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Fiber } from "@deepseek-ai/cordis";
import { pluginDisplayName, type MicrovacBuiltInPlugin, type MicrovacPluginState } from "@paperclipai/shared";

/**
 * Plugins the kernel always runs, outside `microvac.yml` (ADR 0011: shown
 * read-only in Settings > Plugins), and the descriptions of the `cordis:`
 * modules an entry of `microvac.yml` can load.
 */

export interface BuiltInDescriptor {
  id: string;
  /** Package name, or `cordis:<module>` for code that lives in the server package. */
  name: string;
  displayName?: string;
  description: string;
}

export const KERNEL_BUILT_INS = {
  paperclip: {
    id: "paperclip-server",
    name: "@paperclipai/server",
    displayName: "Paperclip server",
    description: "The upstream Paperclip control plane (API, board UI, agent runs), started as a kernel plugin.",
  },
  hermes: {
    id: "hermes-adapter",
    name: "@microvac/hermes-adapter",
    displayName: "Hermes adapter",
    description: "Runs Hermes agents, on the local CLI or through a Hermes gateway. Microvac skills reach Hermes as an external skills directory per agent (ADR 0028).",
  },
  blockReasons: {
    id: "block-reasons",
    name: "cordis:microvac/block-reasons",
    displayName: "Block reasons",
    description: "Registry of block reasons and Microvac's default reasons.",
  },
  taskRouting: {
    id: "task-routing-port",
    name: "cordis:microvac/task-routing-port",
    displayName: "Task routing port",
    description: "Reads and assigns tasks for the task routing plugin.",
  },
  sales: {
    id: "sales-port",
    name: "cordis:microvac/sales-port",
    displayName: "Sales port",
    description: "State, vault, decision cards and runs for the sales plugin.",
  },
  taskModes: {
    id: "task-modes",
    name: "cordis:microvac/task-modes",
    displayName: "Task modes",
    description: "Registry of the task modes plugins add to the core modes (ADR 0018).",
  },
  isolatedHost: {
    id: "isolated-plugin-host",
    name: "cordis:microvac/isolated-plugin-host",
    displayName: "Isolated plugin host",
    description: "Runs Paperclip plugins in isolated workers.",
  },
} as const satisfies Record<string, BuiltInDescriptor>;

/** Client plugins every page boots (see `BUILTIN_CLIENT_PLUGINS`). */
export const CLIENT_BUILT_IN_DESCRIPTIONS: Record<string, string> = {
  "@deepseek-ai/dsh-client-modules": "Serves the browser code of the plugins.",
  "@deepseek-ai/dsh-client-ui-slots": "Slot registry the plugins add their panels to.",
  "@deepseek-ai/dsh-client-ui-renderer": "Renders the plugin panels with React.",
};

/** Descriptions of the `cordis:` modules `microvac.yml` can load, by module key. */
export const BUILT_IN_MODULE_DESCRIPTIONS: Record<string, string> = {
  "microvac/push-notifications": "Sends Web Push notifications when an issue gets a block reason.",
  "microvac/marketplace": "Holds the marketplace sources of Settings > Plugins. Runs nothing.",
};

const fromServer = createRequire(new URL("../../../package.json", import.meta.url));

/** `package.json` of a package resolvable from `require`, or null. */
export function readPackageJson(require: NodeJS.Require, name: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(require.resolve(`${name}/package.json`), "utf8")) as Record<string, unknown>;
  } catch {
    // The package may not export its package.json: walk up from its entry point.
  }
  let dir: string;
  try {
    dir = path.dirname(require.resolve(name));
  } catch {
    return null;
  }
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      if (pkg.name === name) return pkg;
    } catch {
      // No package.json at this level.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** `package.json` of a package the server ships, or null. */
export function serverPackageJson(name: string): Record<string, unknown> | null {
  return readPackageJson(fromServer, name);
}

/** `FiberState` is a const enum, so its values are spelled out here: PENDING, LOADING, ACTIVE, FAILED. */
export function fiberState(fiber: Fiber | undefined, disabled = false): MicrovacPluginState {
  if (disabled) return "stopped";
  switch (fiber?.state as number | undefined) {
    case 0:
    case 1:
      return "starting";
    case 2:
      return "running";
    case 3:
      return "failed";
    default:
      return "stopped";
  }
}

/** Startup error a failed fiber keeps until its next update (Cordis stores it privately). */
export function fiberError(fiber: Fiber | undefined): string | null {
  const error = (fiber as unknown as { _error?: unknown } | undefined)?._error;
  if (error === undefined || error === null) return null;
  return error instanceof Error ? error.message : String(error);
}

export class BuiltInPlugins {
  private readonly entries: { descriptor: BuiltInDescriptor; fiber: () => Fiber | undefined }[] = [];

  add(descriptor: BuiltInDescriptor, fiber: Fiber | (() => Fiber | undefined) | undefined): void {
    this.entries.push({ descriptor, fiber: typeof fiber === "function" ? fiber : () => fiber });
  }

  list(): MicrovacBuiltInPlugin[] {
    return this.entries.map(({ descriptor, fiber }) => {
      const version = descriptor.name.startsWith("cordis:") ? null : serverPackageJson(descriptor.name)?.version;
      return {
        id: descriptor.id,
        name: descriptor.name,
        displayName: descriptor.displayName ?? pluginDisplayName(descriptor.name),
        description: descriptor.description,
        version: typeof version === "string" ? version : null,
        state: fiberState(fiber()),
        trustLevel: "internal",
      };
    });
  }
}

let active: BuiltInPlugins | null = null;

/** The running kernel's built-in plugins, or null when no kernel runs. */
export function activeBuiltInPlugins(): BuiltInPlugins | null {
  return active;
}

export function mountBuiltInPlugins(plugins: BuiltInPlugins): () => void {
  active = plugins;
  return () => {
    if (active === plugins) active = null;
  };
}
