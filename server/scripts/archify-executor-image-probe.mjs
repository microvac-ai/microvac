#!/usr/bin/env node
// Archify isolated-executor image probe (MON-1591, infra follow-up to
// MON-1483/MON-1538). Runs inside the built Microvac target image (never in
// the dev sandbox, which has no usable Docker daemon — see
// scripts/archify/target-image-boot-smoke.sh) and exercises
// `runArchifyIsolatedExecutor` directly, on a throwaway fixture command, not
// on the real `archify` CLI: MON-1591 is scoped to proving the isolation
// *mechanism* is functional on the target image (bwrap + cgroup v2), not to
// installing Archify itself (that remains MON-1419/MON-1484's integration
// work, owned by Takumi).
//
// Unlike server/scripts/archify-prepare-image-probe.mjs (which goes through
// `runArchifyPrepare` and a trusted-root snapshot), this probe calls the
// lower-level executor so it can assert the guarantees the fixture is
// designed to exercise, not just "ok: true":
//   - the fixture process actually ran *inside* the sandbox (a marker file
//     it writes into its read-write workspace is observed afterward, from
//     outside the sandbox);
//   - the fixture's own attempt to reach the network failed from inside the
//     sandbox (recorded by the fixture itself, read back the same way) —
//     this is the one property `bwrap --version` succeeding can never prove
//     on its own: bwrap can answer --version without ever being able to
//     create the namespaces the real sandboxed run needs (e.g. a kernel/LSM
//     policy that restricts unprivileged user namespaces for containers),
//     and a bwrap invocation that fails for that reason still exits
//     non-zero without ever running the wrapped command — which this probe
//     tells apart from "the fixture ran and its own network attempt failed"
//     by requiring the marker file.
//
// Prints one JSON line: either
//   {"ok":false,"reason":"...","detail":"..."}            (fail-closed refusal)
// or
//   {"ok":true, ...ArchifyExecutorRunResult fields,
//    markerObserved: bool, networkAttemptFailed: bool|null}
// scripts/archify/target-image-boot-smoke.sh asserts on this output; an
// `ok: true` run where markerObserved is false, or networkAttemptFailed is
// not true, means bwrap exited without actually running the fixture under
// real isolation — treated as a hard failure, never as a passing proof.
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkArchifyExecutorAvailability, runArchifyIsolatedExecutor } from "../dist/services/archify-executor.js";

const MARKER_NAME = "archify-executor-image-probe.marker";
const NETWORK_EXIT_NAME = "archify-executor-image-probe.network-exit";

// 203.0.113.1 is TEST-NET-3 (RFC 5737): guaranteed non-routable, so a
// connect attempt cannot succeed by chance even if network isolation were
// somehow bypassed and the host happened to have real connectivity. With
// --unshare-net (no network namespace interfaces at all) the connection
// fails immediately (ENETUNREACH/EADDRNOTAVAIL via curl), not via a slow
// timeout — curl's own --max-time is only a backstop.
const fixtureScript = [
  `echo probe-ran > ${MARKER_NAME}`,
  `curl --max-time 3 -s -o /dev/null http://203.0.113.1/ ; echo $? > ${NETWORK_EXIT_NAME}`,
].join(" && ");

async function main() {
  const availability = checkArchifyExecutorAvailability();
  if (!availability.ok) {
    console.log(JSON.stringify(availability));
    return;
  }

  const workspaceDir = mkdtempSync(join(tmpdir(), "archify-executor-image-probe-"));
  try {
    const result = await runArchifyIsolatedExecutor({
      command: "/bin/sh",
      args: ["-c", fixtureScript],
      workspaceDir,
      limits: { memoryBytes: 128 * 1024 * 1024, maxProcesses: 32, cpuSeconds: 10, wallClockMs: 10_000 },
    });

    const markerPath = join(workspaceDir, MARKER_NAME);
    const networkExitPath = join(workspaceDir, NETWORK_EXIT_NAME);
    const markerObserved = existsSync(markerPath);
    const networkExitCode = existsSync(networkExitPath) ? readFileSync(networkExitPath, "utf8").trim() : null;
    // curl exits 0 only on a successful connection+transfer; anything else
    // (including its own timeout/refused/unreachable codes) means the
    // fixture's network attempt did not reach anything.
    const networkAttemptFailed = networkExitCode === null ? null : networkExitCode !== "0";

    console.log(JSON.stringify({ ...result, markerObserved, networkAttemptFailed, networkExitCode }));
  } finally {
    rmSync(workspaceDir, { recursive: true, force: true });
  }
}

await main();
