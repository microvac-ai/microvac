import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { companies, companySkills, createDb, issues } from "@paperclipai/db";
import { forgetTaskModeBasesForTests } from "@paperclipai/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { resolveRunScopedMentionedSkillKeys } from "../../services/heartbeat/run-preparation.js";
import { TaskModeRegistry } from "./registry.js";
import { pickModeSkill } from "./skill.js";

describe("pickModeSkill", () => {
  it("prefers an exact key over a slug", () => {
    const rows = [{ key: "acme/grill-with-docs", slug: "grill-with-docs" }, { key: "grill-with-docs", slug: "other" }];
    expect(pickModeSkill("grill-with-docs", rows)?.key).toBe("grill-with-docs");
    expect(pickModeSkill("grill-with-docs", rows.slice(0, 1))?.key).toBe("acme/grill-with-docs");
    expect(pickModeSkill("missing", rows)).toBeNull();
  });
});

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("the skill of a task's mode joins its runs", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const fibers: { dispose(): Promise<unknown> }[] = [];

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("microvac-task-mode-skill-");
    db = createDb(tempDb.connectionString);
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin({
      name: "test/wayfinder",
      inject: ["taskModes"],
      apply(ctx: Context) {
        ctx.taskModes.register({ id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", skill: "grill-with-docs" });
        ctx.taskModes.register({ id: "wayfinder.research", label: "Research", baseMode: "standard", skill: "not-installed" });
      },
    }));
  }, 30_000);

  afterEach(async () => {
    await db.delete(issues);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => {
    for (const fiber of fibers.reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
    await tempDb?.cleanup();
  });

  async function seed(workMode: string) {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Acme", issuePrefix: `M${companyId.slice(0, 5).toUpperCase()}` });
    await db.insert(companySkills).values({ companyId, key: "acme/grill-with-docs", slug: "grill-with-docs", name: "Grill with docs", markdown: "# Grill" });
    const [issue] = await db.insert(issues).values({ companyId, title: "Shape the launch", workMode }).returning({ id: issues.id });
    return { companyId, issueId: issue!.id };
  }

  it("adds the mode's skill, found by slug, to a task without mentions", async () => {
    const { companyId, issueId } = await seed("wayfinder.grilling");
    expect(await resolveRunScopedMentionedSkillKeys({ db, companyId, issueId })).toEqual(["acme/grill-with-docs"]);
  });

  it("adds nothing for a core mode or a mode whose skill is not installed", async () => {
    const standard = await seed("standard");
    expect(await resolveRunScopedMentionedSkillKeys({ db, ...standard })).toEqual([]);
    const research = await seed("wayfinder.research");
    expect(await resolveRunScopedMentionedSkillKeys({ db, ...research })).toEqual([]);
  });
});
