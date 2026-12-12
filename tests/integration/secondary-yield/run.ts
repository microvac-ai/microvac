import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
const wrapper = join(root, "wrapper.py"), hook = join(root, "pg_deadline.py"), home = join(root, "hermes");
await mkdir(home);
await writeFile(wrapper, extract("tools/paperclip-run-slot.py"));
await writeFile(hook, extract("plugins/paperclip-guard/pg_deadline.py"));
let server: Awaited<ReturnType<typeof import("../../../server/src/__tests__/helpers/runner-api-server.js").startRunnerApiTestServer>> | undefined;
try {
  const { startRunnerApiTestServer } = await import("../../../server/src/__tests__/helpers/runner-api-server.js");
  const { agents, companies, heartbeatRuns } = await import("../../../packages/db/src/index.js");
  const { requestSecondaryRunYield } = await import("../../../server/src/services/heartbeat/secondary-run-yield.js");
  server = await startRunnerApiTestServer({ deploymentMode: "local_trusted" });
  const db = server.db, companyId = randomUUID(), agentId = randomUUID(), runId = randomUUID();
  await db.insert(companies).values({ id: companyId, name: "Isolated yield test", issuePrefix: "YT" });
  await db.insert(agents).values({ id: agentId, companyId, name: "Fixture", adapterType: "hermes_local", adapterConfig: {} });
  await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", slotClass: "secondary", startedAt: new Date(), contextSnapshot: {} });
  const [waiting] = await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "queued", slotClass: "primary", contextSnapshot: {} }).returning();
  const now = new Date();
  const request = await requestSecondaryRunYield(db, waiting!, now);
  assert.equal(request?.runId, runId);
  const response = await fetch(`${server.apiUrl}/api/heartbeat-runs/${runId}`);
  assert.equal(response.status, 200);
  const run = await response.json() as { slotClass: string; yieldRequestedAt: string; yieldDeadlineAt: string };
  assert.equal(run.slotClass, "secondary");
  assert.equal(run.yieldRequestedAt, now.toISOString());
  assert.equal(run.yieldDeadlineAt, new Date(now.getTime() + 600_000).toISOString());
  const { createLocalAgentJwt } = await import("../../../server/src/agent-auth-jwt.js");
  const token = createLocalAgentJwt(agentId, companyId, "hermes_local", runId);
  assert.ok(token);
  const child = spawn("python3", [wrapper, "chat"], { env: {
    PATH: process.env.PATH!, HOME: root, TMPDIR: root, HERMES_HOME: home,
    PAPERCLIP_API_URL: server.apiUrl, PAPERCLIP_API_KEY: token, PAPERCLIP_RUN_ID: runId, PAPERCLIP_TASK_ID: "fixture",
    PAPERCLIP_RUN_SLOT_LOCK_DIR: join(root, "locks"), PAPERCLIP_HERMES_INSTALL_ROOT: join(root, "no-install"),
    PAPERCLIP_REAL_HERMES: resolve("tests/integration/secondary-yield/hermes-fixture.py"), YIELD_HOOK: hook,
  }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  child.stdout.on("data", data => { out += data; });
  child.stderr.on("data", data => { err += data; });
  const result = await new Promise<number | null>((resolveResult, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("wrapper timeout")); }, 30_000);
    child.on("error", reject);
    child.on("close", code => { clearTimeout(timer); resolveResult(code); });
  });
  assert.equal(result, 0, `wrapper failed: ${out}\n${err}`);
  const line = out.split("\n").find(value => value.startsWith('{"request"'));
  assert.ok(line, `fixture did not report: ${out}\n${err}`);
  const received = JSON.parse(line);
  assert.deepEqual(received.request, { yieldRequestedAt: run.yieldRequestedAt, yieldDeadlineAt: run.yieldDeadlineAt });
  assert.equal(received.second, null);
  console.log(`PASS real server → HTTP → company-os ${revision} wrapper → hook; one notification`);
} finally {
  await server?.close();
  await rm(root, { recursive: true, force: true });
}
