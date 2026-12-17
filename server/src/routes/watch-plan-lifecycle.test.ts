import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Db } from "@paperclipai/db";
import { issueRoutes } from "./issues.js";
import { microvacWatchPlanTemplateRoutes } from "./microvac-watch-plan-templates.js";
import { microvacWatchPlanTemplateProposalRoutes } from "./microvac-watch-plan-template-proposals.js";
import { errorHandler } from "../middleware/index.js";
import { serveWatchPlanPlugin } from "../microvac/watch-plan/port.js";

const unusedDb = {} as Db;

describe("watch plan plugin routes", () => {
  it("withdraws issue watch plan routes before validation when stopped", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", issueRoutes(unusedDb, {} as never));
    app.use(errorHandler);
    expect((await request(app).post("/api/issues/123/watch-plan").send({})).status).toBe(404);
    expect((await request(app).get("/api/issues/123/watch-plan")).status).toBe(404);
    const stop = serveWatchPlanPlugin();
    try {
      expect((await request(app).post("/api/issues/123/watch-plan").send({})).status).toBe(400);
    } finally {
      stop();
    }
    expect((await request(app).post("/api/issues/123/watch-plan").send({})).status).toBe(404);
  });

  it("returns 404 before validation when the plugin is stopped", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", microvacWatchPlanTemplateRoutes(unusedDb));
    app.use("/api", microvacWatchPlanTemplateProposalRoutes(unusedDb));
    app.use(errorHandler);
    expect((await request(app).post("/api/projects/123/watch-plan-templates").send({})).status).toBe(404);
    expect((await request(app).post("/api/issues/123/watch-plan-template-proposals").send({})).status).toBe(404);
    const stop = serveWatchPlanPlugin();
    try {
      expect((await request(app).post("/api/projects/123/watch-plan-templates").send({})).status).toBe(400);
      expect((await request(app).post("/api/issues/123/watch-plan-template-proposals").send({})).status).toBe(400);
    } finally {
      stop();
    }
    expect((await request(app).post("/api/projects/123/watch-plan-templates").send({})).status).toBe(404);
    expect((await request(app).post("/api/issues/123/watch-plan-template-proposals").send({})).status).toBe(404);
  });
});
