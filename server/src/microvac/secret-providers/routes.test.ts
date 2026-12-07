import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { isPrivateMicrovacPluginConfigHttpRequest } from "../../middleware/http-log-policy.js";
import { microvacSecretProviderRoutes } from "./routes.js";

const PATH = "/api/microvac/companies/c-1/secret-provider-configs/v-1/actions/unlock";

function app(actor: Record<string, unknown>) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    (req as unknown as { actor: unknown }).actor = actor;
    next();
  });
  server.use("/api", microvacSecretProviderRoutes({} as never, { attachHost: false }));
  server.use(errorHandler);
  return server;
}

describe("secret provider vault action routes (ADR 0023)", () => {
  it("keep the action body out of the HTTP logs", () => {
    expect(isPrivateMicrovacPluginConfigHttpRequest(PATH)).toBe(true);
  });

  it("refuse an agent", async () => {
    const res = await request(app({ type: "agent", agentId: "a-1", companyId: "c-1" }))
      .post(PATH)
      .send({ password: "fake-pw" });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain("fake-pw");
  });

  it("refuse a board user of another company", async () => {
    const res = await request(app({ type: "board", userId: "u-1", source: "session", isInstanceAdmin: false, companyIds: ["c-2"] }))
      .post(PATH)
      .send({ password: "fake-pw" });
    expect(res.status).toBe(403);
  });

  it("validate the body before touching the vault", async () => {
    const res = await request(app({ type: "board", userId: "u-1", source: "session", isInstanceAdmin: true }))
      .post(PATH)
      .send(["not", "an", "object"]);
    expect(res.status).toBe(400);
  });
});
