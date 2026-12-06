import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { LegacyServerDeps, ShutdownSignal } from "./kernel/legacy-paperclip.js";
import { startMicrovacServer, type MicrovacServerOptions } from "./kernel/start.js";
import { defaultIssueCreateStatus } from "./issue-default-status.js";

type FakeServer = { shutdown: (signal?: ShutdownSignal) => Promise<void> };

describe("defaultIssueCreateStatus", () => {
  let dir: string;
  let configPath: string;
  let options: MicrovacServerOptions<FakeServer> & {
    startLegacyServer: Mock<(deps: LegacyServerDeps) => Promise<FakeServer>>;
  };
  let started: FakeServer | undefined;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "microvac-issue-default-status-"));
    configPath = path.join(dir, "microvac.yml");
    options = {
      configPath,
      createPluginWorkerManager: () => ({ stopAll: async () => {} }) as never,
      startLegacyServer: vi.fn(async (_deps: LegacyServerDeps) => ({ shutdown: async () => {} })),
    };
  });

  afterEach(async () => {
    await started?.shutdown("SIGTERM");
    started = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it("defaults to todo with no kernel running", () => {
    expect(defaultIssueCreateStatus()).toBe("todo");
  });

  it("defaults to todo when the plugin runs with no explicit status", async () => {
    writeFileSync(configPath, ["- id: issue-defaults", '  name: "@microvac/plugin-issue-defaults"', ""].join("\n"));
    started = await startMicrovacServer(options);
    expect(defaultIssueCreateStatus()).toBe("todo");
  });

  it("follows the plugin's status setting when changed to backlog", async () => {
    writeFileSync(
      configPath,
      ["- id: issue-defaults", '  name: "@microvac/plugin-issue-defaults"', "  config:", "    status: backlog", ""].join("\n"),
    );
    started = await startMicrovacServer(options);
    expect(defaultIssueCreateStatus()).toBe("backlog");
  });

  it("falls back to todo when microvac.yml has no issue-defaults entry", async () => {
    writeFileSync(configPath, ["- id: bottom-bar", '  name: "@microvac/plugin-bottom-bar"', ""].join("\n"));
    started = await startMicrovacServer(options);
    expect(defaultIssueCreateStatus()).toBe("todo");
  });
});
