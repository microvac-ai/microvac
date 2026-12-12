import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// A fresh process prevents the live Paperclip environment from reaching this app.
for (const key of Object.keys(process.env)) if (key.startsWith("PAPERCLIP_") || key.startsWith("MICROVAC_")) delete process.env[key];
const root = await mkdtemp(join(tmpdir(), "microvac-yield-integration-"));
process.env.PAPERCLIP_HOME = join(root, "server-home");
process.env.PAPERCLIP_CONFIG = join(root, "missing-config.json");
process.env.PAPERCLIP_AGENT_JWT_SECRET = randomUUID() + randomUUID();
const companyOs = process.env.COMPANY_OS_REPO;
if (!companyOs) throw new Error("Set COMPANY_OS_REPO to a local company-os Git repository");
const revision = "559e2fc32844bdaa04972839fd04fcfd07578862";
const extract = (path: string) => execFileSync("git", ["-C", companyOs, "show", `${revision}:${path}`]);
const wrapper = join(root, "wrapper.py"), hook = join(root, "pg_deadline.py");
await writeFile(wrapper, extract("tools/paperclip-run-slot.py"));
await writeFile(hook, extract("plugins/paperclip-guard/pg_deadline.py"));
// The continuation's adapter command: it records that the continuation really executed.
const continuationCommand = join(root, "continuation.py");
await writeFile(continuationCommand, "#!/usr/bin/env python3\nimport os\nopen(os.environ['CONTINUATION_MARKER'], 'a').write(os.environ['PAPERCLIP_RUN_ID'] + '\\n')\n");
await chmod(continuationCommand, 0o755);
let server: Awaited<ReturnType<typeof import("../../../server/src/__tests__/helpers/runner-api-server.js").startRunnerApiTestServer>> | undefined;
let childPid: number | undefined;
try {
  const { startRunnerApiTestServer } = await import("../../../server/src/__tests__/helpers/runner-api-server.js");
  const { agents, companies, heartbeatRuns, issueRecoveryActions, issues } = await import("../../../packages/db/src/index.js");
  const { requestSecondaryRunYield } = await import("../../../server/src/services/heartbeat/secondary-run-yield.js");
  const { createLocalAgentJwt } = await import("../../../server/src/agent-auth-jwt.js");
  const { runningProcesses } = await import("../../../server/src/adapters/index.js");
  const { heartbeatService } = await import("../../../server/src/services/heartbeat.js");
  server = await startRunnerApiTestServer({ deploymentMode: "local_trusted" });
  const { eq } = await import("../../../server/node_modules/drizzle-orm/index.js");
  const db = server.db, apiUrl = server.apiUrl;
  const heartbeat = heartbeatService(db, { runtimeEnv: {} });

  // One cession of an issue-scoped secondary run whose predecessor was claimed
  // for `adapterType`. The claim records that adapter on the run (as the real
  // claim does); recovery reads that immutable evidence, never the agent's
  // current settings, to decide whether a fresh turn may continue the work.
  async function cede(adapterType: "hermes_local" | "process") {
    const companyId = randomUUID(), agentId = randomUUID(), runId = randomUUID(), issueId = randomUUID();
    const scenario = join(root, adapterType), home = join(scenario, "hermes"), marker = join(scenario, "continuation.txt");
    await mkdir(home, { recursive: true });
    const adapterConfig = adapterType === "hermes_local"
      ? { hermesCommand: continuationCommand, command: continuationCommand, env: { CONTINUATION_MARKER: marker } }
      : { command: continuationCommand, env: { CONTINUATION_MARKER: marker } };
    await db.insert(companies).values({ id: companyId, name: `Isolated yield test ${adapterType}`, issuePrefix: adapterType === "process" ? "YP" : "YH", defaultResponsibleUserId: "local-board" });
    await db.insert(agents).values({ id: agentId, companyId, name: "Fixture", adapterType, adapterConfig });
    await db.insert(issues).values({ id: issueId, companyId, title: "Isolated continuation", status: "in_progress", assigneeAgentId: agentId, responsibleUserId: "local-board" });
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, issueId, scopeKind: "issue", status: "running", slotClass: "secondary",
      runtimeMode: "legacy", runtimeModeResolvedAt: new Date(), startedAt: new Date(), contextSnapshot: { issueId, taskId: issueId },
      runnerProfileJson: { adapterDispatch: { adapterType } } });
    await db.update(issues).set({ executionRunId: runId }).where(eq(issues.id, issueId));
    const [waiting] = await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "queued", slotClass: "primary", contextSnapshot: {} }).returning();
    const now = new Date();
    const request = await requestSecondaryRunYield(db, waiting!, now);
    assert.equal(request?.runId, runId);
    await db.delete(heartbeatRuns).where(eq(heartbeatRuns.id, waiting!.id));
    const response = await fetch(`${apiUrl}/api/heartbeat-runs/${runId}`);
    assert.equal(response.status, 200);
    const run = await response.json() as { slotClass: string; yieldRequestedAt: string; yieldDeadlineAt: string };
    assert.equal(run.slotClass, "secondary");
    assert.equal(run.yieldRequestedAt, now.toISOString());
    assert.equal(run.yieldDeadlineAt, new Date(now.getTime() + 600_000).toISOString());
    const token = createLocalAgentJwt(agentId, companyId, "hermes_local", runId);
    assert.ok(token);
    const child = spawn("python3", [wrapper, "chat"], { env: {
      PATH: process.env.PATH!, HOME: scenario, TMPDIR: scenario, HERMES_HOME: home,
      PAPERCLIP_API_URL: apiUrl, PAPERCLIP_API_KEY: token, PAPERCLIP_RUN_ID: runId, PAPERCLIP_TASK_ID: "fixture",
      PAPERCLIP_RUN_SLOT_LOCK_DIR: join(scenario, "locks"), PAPERCLIP_HERMES_INSTALL_ROOT: join(scenario, "no-install"),
      PAPERCLIP_REAL_HERMES: resolve("tests/integration/secondary-yield/hermes-fixture.py"), YIELD_HOOK: hook, YIELD_WAIT_FOR_STOP: "1",
    }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const ready = new Promise<void>((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error(`wrapper timeout: ${out}\n${err}`)), 30_000);
      child.stdout.on("data", data => { out += data; if (out.includes('\n') && out.includes('{"request"')) { clearTimeout(timer); resolveReady(); } });
      child.on("error", reject);
      child.on("exit", () => reject(new Error(`wrapper exited early: ${out}\n${err}`)));
    });
    child.stderr.on("data", data => { err += data; });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolveExit => child.once("exit", (code, signal) => resolveExit({ code, signal })));
    assert.ok(child.pid);
    childPid = child.pid;
    runningProcesses.set(runId, { child, processGroupId: child.pid, graceSec: 0 });
    await ready;
    assert.equal((await heartbeat.tickExpiredSecondaryRunCessions(now)).checked, 0);
    const due = new Date(run.yieldDeadlineAt);
    const stopped = await heartbeat.tickExpiredSecondaryRunCessions(due);
    assert.equal(stopped.stopped, 1, JSON.stringify(stopped));
    const exit = await exited;
    childPid = undefined;
    assert.ok(exit.signal || exit.code !== 0, JSON.stringify(exit));
    const [cancelled] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    assert.equal(cancelled?.status, "cancelled");
    const continued = await heartbeat.tickExpiredSecondaryRunCessions(due);
    assert.equal(continued.continued, 1, JSON.stringify(continued));
    const continuations = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.retryOfRunId, runId));
    assert.equal(continuations.length, 1);
    assert.equal(continuations[0]?.status, "queued");
    assert.equal((await heartbeat.tickExpiredSecondaryRunCessions(due)).checked, 0);
    await heartbeat.resumeQueuedRunsForAgent(companyId, agentId);
    await heartbeat.drainActiveRunExecutions();
    const line = out.split("\n").find(value => value.startsWith('{"request"'));
    assert.ok(line, `fixture did not report: ${out}\n${err}`);
    const received = JSON.parse(line);
    assert.deepEqual(received.request, { yieldRequestedAt: run.yieldRequestedAt, yieldDeadlineAt: run.yieldDeadlineAt });
    assert.equal(received.second, null);
    const [executed] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, continuations[0]!.id));
    const holds = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.sourceIssueId, issueId));
    return { continuationId: continuations[0]!.id, executed: executed!, marker: await readFile(marker, "utf8").catch(() => null), holds };
  }

  // A conversation adapter continues the task in a fresh turn: the
  // continuation runs exactly once.
  const conversation = await cede("hermes_local");
  assert.equal(conversation.executed.status, "succeeded", JSON.stringify(conversation.executed));
  assert.equal(conversation.marker, `${conversation.continuationId}\n`);
  // A process adapter can replay the action itself: the reconciliation hold
  // still refuses the automatic continuation, which never executes.
  const replayable = await cede("process");
  assert.equal(replayable.executed.status, "cancelled");
  assert.equal(replayable.executed.errorCode, "execution_reconciliation_required");
  assert.equal(replayable.marker, null);
  assert.deepEqual(replayable.holds.map(hold => [hold.cause, hold.status]), [["legacy_execution_requires_reconciliation", "active"]]);
  console.log("PASS hermes_local: wrapper stopped at simulated deadline; one continuation executed once. "
    + "process: continuation refused by execution_reconciliation_required; no execution");
} finally {
  if (childPid) { try { process.kill(-childPid, "SIGKILL"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; } }
  await server?.close();
  await rm(root, { recursive: true, force: true });
}
