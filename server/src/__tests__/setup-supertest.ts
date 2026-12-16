import fs from "node:fs";
import { createIsolatedTestHome } from "./helpers/isolated-test-home.js";
import { beforeEach } from "vitest";
import { createRequire } from "node:module";
import type { AddressInfo, Server as NetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Server as TlsServer } from "node:tls";
import { registerBuiltinMonitorKinds } from "../microvac/monitor-registry-builtins.js";
import { registerMonitorKind } from "../microvac/monitor-registry.js";
import { PROBE_MONITOR_PLUGIN_KINDS } from "../microvac/probe-monitors/port.js";
import { displayableProbeMonitorExternalRef } from "../microvac/probe-monitors/policy.js";

// MON-1855: `registerBuiltinMonitorKinds` normally runs once, as a side
// effect of `createHeartbeatScheduling` at server boot (services/heartbeat/scheduling.ts).
// Vitest gives each test file its own module graph (`isolate: true` below),
// so a file that validates `setTaskMonitorSchema`/`issueExecutionPolicySchema`
// against a kind such as `github_pr_checks` without booting the heartbeat
// service first sees it as unknown (ISSUE_EXECUTION_MONITOR_KINDS is empty by
// design since MON-1841 — these kinds are plugin-registered at runtime).
// Registering the no-op stub here, once per test file, restores the same
// "kind known" state every real server process has, without giving any test
// a live PR-CI/probe evaluator it did not ask for.
registerBuiltinMonitorKinds({ prCiMonitor: { evaluate: async () => null } });
for (const kind of PROBE_MONITOR_PLUGIN_KINDS) {
  registerMonitorKind({
    kind,
    evaluate: async () => null,
    pendingSkipReason: kind === "external_service" ? "external_service_pending" : "probe_pending",
    ...(kind === "external_service" ? {} : { redactExternalRef: (value: string, k: string) => displayableProbeMonitorExternalRef(k, value) }),
  });
}


type SupertestServer = NetServer & {
  address(): ReturnType<NetServer["address"]>;
  listen(port: number): NetServer;
};

type SupertestTestInstance = {
  _server?: SupertestServer;
};

type SupertestTestConstructor = {
  prototype: {
    serverAddress(this: SupertestTestInstance, app: SupertestServer, path: string): string;
    __paperclipLoopbackPatched?: boolean;
  };
};

// Keep the original home available only for read-only host port-lease checks.
process.env.PAPERCLIP_TEST_HOST_HOME ??= process.env.PAPERCLIP_HOME?.trim() || path.join(os.homedir(), ".paperclip");

// Receipt-spool recovery must never scan a developer's instance during tests.
const { home: paperclipTestHome, cleanup: cleanupPaperclipTestHome } = createIsolatedTestHome();
process.env.PAPERCLIP_HOME = paperclipTestHome;
process.env.PAPERCLIP_CONFIG = path.join(paperclipTestHome, "config.json");
process.env.PAPERCLIP_INSTANCE_ID = `vt-${process.pid}`;
// Setup-file afterAll hooks run before suites drain asynchronous heartbeats.
// Cleanup at worker exit, after all suite teardown, avoids deleting live state.
process.once("exit", cleanupPaperclipTestHome);

const require = createRequire(import.meta.url);
const SupertestTest = require("supertest/lib/test.js") as SupertestTestConstructor;

if (!process.env.CODEX_HOME) {
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-vitest-codex-home-"));
  fs.writeFileSync(path.join(codexHome, "auth.json"), '{"OPENAI_API_KEY":"sk-vitest"}\n', { mode: 0o600 });
  process.env.CODEX_HOME = codexHome;
}

// The automatic Tailscale HTTPS default (PAP-17158) probes for a real host
// broker socket, so leaving it enabled would make every test that starts a
// service named `paperclip-dev` behave differently on a broker-capable host
// than on CI. Tests that exercise the default opt in explicitly.
if (!process.env.PAPERCLIP_MANAGED_RUNTIME_HTTPS) {
  process.env.PAPERCLIP_MANAGED_RUNTIME_HTTPS = "off";
}

if (!SupertestTest.prototype.__paperclipLoopbackPatched) {
  SupertestTest.prototype.serverAddress = function serverAddress(app, path) {
    const addr = app.address();

    if (!addr) {
      this._server = app.listen(0) as SupertestServer;
    }

    const listeningAddress = app.address() as AddressInfo | string | null;
    if (!listeningAddress || typeof listeningAddress === "string") {
      throw new Error("Expected Supertest server to listen on a TCP port");
    }

    const host = listeningAddress.address === "::"
      ? "[::1]"
      : listeningAddress.address === "0.0.0.0"
        ? "127.0.0.1"
        : listeningAddress.address;
    const protocol = app instanceof TlsServer ? "https" : "http";
    return `${protocol}://${host}:${listeningAddress.port}${path}`;
  };

  SupertestTest.prototype.__paperclipLoopbackPatched = true;
}

beforeEach(async () => {
  const { invalidateInstanceSettingsCache } = await import("../services/instance-settings-cache.js");
  invalidateInstanceSettingsCache();
});
