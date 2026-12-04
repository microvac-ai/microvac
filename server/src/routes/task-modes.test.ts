import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { forgetTaskModeBasesForTests } from "@paperclipai/shared";
import { Context } from "@deepseek-ai/cordis";
import { TaskModeRegistry, type TaskModeDefinition } from "../microvac/task-modes/registry.js";
import { taskModeRoutes } from "./task-modes.js";
import { errorHandler } from "../middleware/index.js";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_COMPANY_ID = "22222222-2222-4222-8222-222222222222";

const grilling: TaskModeDefinition = {
  id: "wayfinder.grilling",
  label: "Grilling",
  baseMode: "ask",
  skill: "grill-with-docs",
  isAvailable: (companyId) => companyId === COMPANY_ID,
};

function buildApp(actor: Record<string, unknown>) {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { actor: unknown }).actor = actor;
    next();
  });
  app.use("/api", taskModeRoutes());
  app.use(errorHandler);
  return app;
}

describe("GET /companies/:companyId/task-modes", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];

  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
  });

  it("lists only the core modes without an active plugin", async () => {
    const app = buildApp({ type: "agent", companyId: COMPANY_ID });
    const res = await request(app).get(`/api/companies/${COMPANY_ID}/task-modes`).send();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.modes.map((mode: { id: string }) => mode.id)).toEqual(["standard", "planning", "ask"]);
  });

  it("lists an available plugin mode after the core ones", async () => {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(
      await root.plugin({
        name: "test/modes",
        inject: ["taskModes"],
        apply(ctx: Context) {
          ctx.taskModes.register(grilling);
        },
      }),
    );

    const app = buildApp({ type: "agent", companyId: COMPANY_ID });
    const res = await request(app).get(`/api/companies/${COMPANY_ID}/task-modes`).send();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.modes.map((mode: { id: string }) => mode.id)).toEqual([
      "standard",
      "planning",
      "ask",
      "wayfinder.grilling",
    ]);

    // Another company for which the plugin mode is not available sees only the core modes.
    const otherApp = buildApp({ type: "agent", companyId: OTHER_COMPANY_ID });
    const otherRes = await request(otherApp).get(`/api/companies/${OTHER_COMPANY_ID}/task-modes`).send();
    expect(otherRes.body.modes.map((mode: { id: string }) => mode.id)).toEqual(["standard", "planning", "ask"]);
  });

  it("refuses an agent key reading another company's modes", async () => {
    const app = buildApp({ type: "agent", companyId: COMPANY_ID });
    const res = await request(app).get(`/api/companies/${OTHER_COMPANY_ID}/task-modes`).send();
    expect(res.status).toBe(403);
  });
});
