import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { activityLog, agentConfigRevisions, agents, budgetPolicies, companies, createDb, principalPermissionGrants } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { agentInstructionsService } from "../../services/agent-instructions.js";
import { agentService } from "../../services/agents.js";
import { databaseDaneelAgents } from "./service.js";
import { DANEEL_SKILL } from "./skill.js";

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("databaseDaneelAgents", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home: string;
  const previousHome = process.env.PAPERCLIP_HOME;

  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "microvac-daneel-db-"));
    process.env.PAPERCLIP_HOME = home;
    tempDb = await startEmbeddedPostgresTestDatabase("microvac-daneel-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(agentConfigRevisions);
    await db.delete(agents);
    await db.delete(principalPermissionGrants);
    await db.delete(budgetPolicies);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
    if (previousHome === undefined) delete process.env.PAPERCLIP_HOME;
    else process.env.PAPERCLIP_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  it("hires Daneel with its skill as instructions and finds live agents by id or name", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Acme", issuePrefix: `D${companyId.slice(0, 5).toUpperCase()}` });
    const daneelAgents = databaseDaneelAgents(db);
    expect(await daneelAgents.companyExists(companyId)).toBe(true);
    expect(await daneelAgents.companyExists(randomUUID())).toBe(false);

    const hired = await daneelAgents.hire(companyId, { adapterType: "process", userId: "admin" });
    expect(hired.name).toBe("Daneel");
    const stored = await agentService(db).getById(hired.id);
    expect(stored?.adapterType).toBe("process");
    const bundle = await agentInstructionsService(db).readFile(stored!, "AGENTS.md");
    expect(bundle.content).toBe(DANEEL_SKILL);

    expect(await daneelAgents.byId(companyId, hired.id)).toMatchObject({ id: hired.id, name: "Daneel" });
    expect(await daneelAgents.byReference(companyId, "Daneel")).toMatchObject({ id: hired.id });
    expect(await daneelAgents.byReference(randomUUID(), "Daneel")).toBeNull();

    await daneelAgents.recordProvisioned(companyId, hired, "admin");
    const [entry] = await db.select().from(activityLog).where(and(eq(activityLog.entityId, hired.id), eq(activityLog.action, "microvac.daneel.provisioned")));
    expect(entry).toMatchObject({ action: "microvac.daneel.provisioned", actorType: "user", actorId: "admin" });

    await db.update(agents).set({ status: "terminated" }).where(eq(agents.id, hired.id));
    expect(await daneelAgents.byId(companyId, hired.id)).toBeNull();
  });
});
