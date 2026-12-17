import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { isSecretSensitiveHttpRequest } from "../../middleware/http-log-policy.js";
import { microvacSecretRequestRoutes } from "./routes.js";

function app(actor: Record<string, unknown>, opts: { attachPort?: boolean } = {}) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    (req as unknown as { actor: unknown }).actor = actor;
    next();
  });
  server.use("/api", microvacSecretRequestRoutes({} as never, opts));
  server.use(errorHandler);
  return server;
}

describe("secret request routes (ADR 0019)", () => {
  it("keep the fulfil body out of the HTTP logs", () => {
    expect(isSecretSensitiveHttpRequest("POST", "/api/microvac/issues/i-1/secret-requests/c-1/fulfil")).toBe(true);
    expect(isSecretSensitiveHttpRequest("POST", "/api/microvac/issues/i-1/secret-requests/c-1/refuse")).toBe(true);
  });

  it("refuse an agent filling a secret", async () => {
    const res = await request(app({ type: "agent", agentId: "a-1", companyId: "c-1" }))
      .post("/api/microvac/issues/i-1/secret-requests/c-1/fulfil")
      .send({ value: "sk", scope: { kind: "requester" } });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain("sk\"");
  });

  it("validate the body before touching the vault", async () => {
    const res = await request(app({ type: "board", userId: "u-1", source: "session", isInstanceAdmin: true }))
      .post("/api/microvac/issues/i-1/secret-requests/c-1/fulfil")
      .send({ value: "", scope: { kind: "all" } });
    expect(res.status).toBe(400);
  });

  it("turned off (plugin not attached): rejects cleanly instead of crashing (MON-1842)", async () => {
    const res = await request(app({ type: "board", userId: "u-1", source: "session", isInstanceAdmin: true, companyIds: ["c-1"] }, { attachPort: false }))
      .get("/api/microvac/companies/c-1/secret-scopes");
    expect(res.status).toBe(409);
    expect(res.body?.code).toBe("secret_requests_disabled");
  });
});
