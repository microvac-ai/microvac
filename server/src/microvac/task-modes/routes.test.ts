import { Context } from "@deepseek-ai/cordis";
import express from "express";
import request from "supertest";
import { forgetTaskModeBasesForTests } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { TaskModeRegistry } from "./registry.js";
import { microvacTaskModeRoutes } from "./routes.js";

const board = (companyIds: string[]) => ({
  type: "board",
  userId: "u1",
  source: "session",
  isInstanceAdmin: false,
  companyIds,
  memberships: companyIds.map((companyId) => ({ companyId, status: "active", membershipRole: "owner" })),
});

function createApp(actor: unknown) {
  const app = express();
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacTaskModeRoutes());
  app.use(errorHandler);
  return app;
}

describe("GET /api/microvac/task-modes/companies/:companyId", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0).reverse()) await fiber.dispose();
    forgetTaskModeBasesForTests();
  });

  it("lists the core modes then the company's plugin modes", async () => {
    const root = new Context();
    fibers.push(await root.plugin(TaskModeRegistry));
    fibers.push(await root.plugin({
      name: "test/wayfinder",
      inject: ["taskModes"],
      apply(ctx: Context) {
        ctx.taskModes.register({ id: "wayfinder.grilling", label: "Grilling", baseMode: "ask", isAvailable: (id) => id === "c1" });
      },
    }));
    const c1 = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/task-modes/companies/c1");
    expect(c1.status).toBe(200);
    expect(c1.body.modes.map((mode: { id: string }) => mode.id)).toEqual(["standard", "planning", "ask", "wayfinder.grilling"]);
    const c2 = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/task-modes/companies/c2");
    expect(c2.body.modes.map((mode: { id: string }) => mode.id)).toEqual(["standard", "planning", "ask"]);
  });

  it("refuses another company", async () => {
    const res = await request(createApp(board(["c1"]))).get("/api/microvac/task-modes/companies/c9");
    expect(res.status).toBe(403);
  });
});
