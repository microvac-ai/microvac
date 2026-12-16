import { randomUUID } from "node:crypto";
import { agents, companies, createDb } from "@paperclipai/db";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { findHermesAdapterAffectedAgents } from "./affected-agents.js";

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("findHermesAdapterAffectedAgents", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("microvac-hermes-adapter-affected-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany(name: string) {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name, issuePrefix: `M${companyId.slice(0, 5).toUpperCase()}` });
    return companyId;
  }

  it("lists agents on hermes_local or hermes_gateway, across every company", async () => {
    const acme = await seedCompany("Acme");
    const other = await seedCompany("Globex");
    await db.insert(agents).values([
      { companyId: acme, name: "Kenji", adapterType: "hermes_local" },
      { companyId: other, name: "Daneel", adapterType: "hermes_gateway" },
      { companyId: acme, name: "Claude runner", adapterType: "claude_local" },
    ]);

    const affected = await findHermesAdapterAffectedAgents(db);

    expect(affected.map((a) => a.name).sort()).toEqual(["Daneel", "Kenji"]);
    const kenji = affected.find((a) => a.name === "Kenji");
    expect(kenji).toMatchObject({ companyId: acme, companyName: "Acme", adapterType: "hermes_local" });
    const daneel = affected.find((a) => a.name === "Daneel");
    expect(daneel).toMatchObject({ companyId: other, companyName: "Globex", adapterType: "hermes_gateway" });
  });

  it("returns an empty list when no agent uses the Hermes adapter", async () => {
    const acme = await seedCompany("Acme");
    await db.insert(agents).values({ companyId: acme, name: "Claude runner", adapterType: "claude_local" });

    expect(await findHermesAdapterAffectedAgents(db)).toEqual([]);
  });
});
