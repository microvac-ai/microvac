import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { BOARD_CLAIM_SEED_FILENAME, takeBoardClaimSeed } from "../../board-claim.js";
import { authenticationSettings, normalizePublicUrl, planAuthenticationUpdate } from "./authentication.js";
import { ConfigJournal } from "./journal.js";
import { microvacConfigRoutes, type AuthenticationRouteDeps } from "./routes.js";
import { ConfigService, type InstanceSettingsAccess } from "./service.js";
import { StartupConfigFile } from "./startup-file.js";
import { StartupRestarter } from "./startup-restart.js";

/** A config.json as `paperclipai onboard` writes it for a local instance. */
function localFile(overrides: { server?: Record<string, unknown>; auth?: Record<string, unknown> } = {}) {
  return {
    $meta: { version: 1, updatedAt: "2026-12-01T00:00:00.000Z", source: "onboard" },
    database: { mode: "embedded-postgres" },
    logging: { mode: "file" },
    server: { deploymentMode: "local_trusted", exposure: "private", host: "127.0.0.1", port: 3291, ...overrides.server },
    auth: { baseUrlMode: "auto", disableSignUp: false, ...overrides.auth },
  } as Record<string, unknown>;
}

describe("authentication settings", () => {
  it("reads each setting from config.json, or from the environment that overrides it", () => {
    const fromFile = authenticationSettings(localFile({ auth: { baseUrlMode: "explicit", publicBaseUrl: "https://mv.example.com" } }), {});
    expect(fromFile.deploymentMode).toEqual({ value: "local_trusted", source: "file", envVar: null });
    expect(fromFile.publicUrl).toEqual({ value: "https://mv.example.com", source: "file", envVar: null });
    expect(fromFile.signUpDisabled).toEqual({ value: false, source: "file", envVar: null });

    const fromEnv = authenticationSettings(localFile(), {
      PAPERCLIP_DEPLOYMENT_MODE: "authenticated",
      PAPERCLIP_PUBLIC_URL: "https://env.example.com",
      PAPERCLIP_AUTH_DISABLE_SIGN_UP: "true",
    });
    expect(fromEnv.deploymentMode).toEqual({ value: "authenticated", source: "env", envVar: "PAPERCLIP_DEPLOYMENT_MODE" });
    expect(fromEnv.publicUrl).toEqual({ value: "https://env.example.com", source: "env", envVar: "PAPERCLIP_PUBLIC_URL" });
    expect(fromEnv.signUpDisabled).toEqual({ value: true, source: "env", envVar: "PAPERCLIP_AUTH_DISABLE_SIGN_UP" });
  });

  it("falls back to the defaults when config.json says nothing", () => {
    const settings = authenticationSettings({ server: {}, auth: {} }, {});
    expect(settings.deploymentMode).toEqual({ value: "local_trusted", source: "default", envVar: null });
    expect(settings.exposure.value).toBe("private");
    expect(settings.publicUrl).toEqual({ value: null, source: "default", envVar: null });
    expect(settings.baseUrlMode.value).toBe("auto");
  });

  it("shows a public URL as its origin, as the server rewrites it with a trailing slash at start", () => {
    const settings = authenticationSettings(localFile({ auth: { baseUrlMode: "explicit", publicBaseUrl: "https://mv.example.com/" } }), {});
    expect(settings.publicUrl).toEqual({ value: "https://mv.example.com", source: "file", envVar: null });
  });

  it("accepts an HTTPS origin or an HTTP loopback origin as public URL", () => {
    expect(normalizePublicUrl("https://mv.example.com/")).toBe("https://mv.example.com");
    expect(normalizePublicUrl(" http://localhost:3190 ")).toBe("http://localhost:3190");
    expect(normalizePublicUrl("http://127.0.0.1:3190")).toBe("http://127.0.0.1:3190");
    for (const invalid of ["http://mv.example.com", "https://mv.example.com/app", "https://u:p@mv.example.com", "mv.example.com", "https://mv.example.com?x=1"]) {
      expect(() => normalizePublicUrl(invalid), invalid).toThrow();
    }
  });
});

describe("authentication update plan", () => {
  const accounts = { users: 1, instanceAdmins: 0 };

  it("writes the public URL and the explicit base URL mode together", () => {
    const plan = planAuthenticationUpdate(localFile(), {}, { publicUrl: "https://mv.example.com/" }, accounts);
    expect(plan.entries).toEqual([
      { key: "startup.auth.publicBaseUrl", value: "https://mv.example.com" },
      { key: "startup.auth.baseUrlMode", value: "explicit" },
    ]);
    expect(plan.switchesToAuthenticated).toBe(false);
  });

  it("refuses a switch to authenticated with public exposure and no public URL", () => {
    const file = localFile({ server: { exposure: "public" } });
    expect(() => planAuthenticationUpdate(file, {}, { deploymentMode: "authenticated" }, accounts)).toThrow(
      expect.objectContaining({ status: 422, details: expect.objectContaining({ code: "auth_public_url_required" }) }),
    );
  });

  it("refuses a switch to authenticated when sign-up is closed and nobody has an account", () => {
    const file = localFile({ auth: { disableSignUp: true } });
    expect(() => planAuthenticationUpdate(file, {}, { deploymentMode: "authenticated" }, { users: 0, instanceAdmins: 0 })).toThrow(
      expect.objectContaining({ status: 409, details: expect.objectContaining({ code: "auth_no_account" }) }),
    );
    // Opening sign-up in the same change lets the admin create the first account.
    const plan = planAuthenticationUpdate(file, {}, { deploymentMode: "authenticated", signUpDisabled: false }, { users: 0, instanceAdmins: 0 });
    expect(plan.switchesToAuthenticated).toBe(true);
  });

  it("refuses to change a setting the environment overrides", () => {
    expect(() =>
      planAuthenticationUpdate(localFile(), { PAPERCLIP_PUBLIC_URL: "https://env.example.com" }, { publicUrl: "https://mv.example.com" }, accounts),
    ).toThrow(expect.objectContaining({ status: 409, details: expect.objectContaining({ code: "auth_setting_env_managed", envVar: "PAPERCLIP_PUBLIC_URL" }) }));
  });

  it("sets the exposure back to private and requires a loopback host when switching back to local_trusted", () => {
    const authenticated = localFile({ server: { deploymentMode: "authenticated", exposure: "public" }, auth: { baseUrlMode: "explicit", publicBaseUrl: "https://mv.example.com" } });
    expect(planAuthenticationUpdate(authenticated, {}, { deploymentMode: "local_trusted" }, accounts).entries).toEqual([
      { key: "startup.server.deploymentMode", value: "local_trusted" },
      { key: "startup.server.exposure", value: "private" },
    ]);
    const lan = localFile({ server: { deploymentMode: "authenticated", host: "0.0.0.0", bind: "lan" } });
    expect(() => planAuthenticationUpdate(lan, {}, { deploymentMode: "local_trusted" }, accounts)).toThrow(
      expect.objectContaining({ status: 422, details: expect.objectContaining({ code: "auth_loopback_required" }) }),
    );
  });

  it("leaves out what does not change", () => {
    expect(planAuthenticationUpdate(localFile(), {}, { deploymentMode: "local_trusted", signUpDisabled: false }, accounts).entries).toEqual([]);
    const withUrl = localFile({ auth: { baseUrlMode: "explicit", publicBaseUrl: "https://mv.example.com/" } });
    expect(planAuthenticationUpdate(withUrl, {}, { publicUrl: "https://mv.example.com" }, accounts).entries).toEqual([]);
  });
});

describe("authentication routes", () => {
  const admin = { type: "board", userId: "admin", source: "local_implicit", isInstanceAdmin: true };
  const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };
  let dir: string;
  let configPath: string;
  let journal: ConfigJournal;
  let restarter: StartupRestarter;
  let launches: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-auth-routes-"));
    configPath = path.join(dir, "config.json");
    await writeFile(configPath, `${JSON.stringify(localFile(), null, 2)}\n`, { mode: 0o600 });
    journal = new ConfigJournal(path.join(dir, "journal.json"));
    launches = 0;
    restarter = new StartupRestarter({
      file: new StartupConfigFile(configPath),
      directory: dir,
      windowMinutes: async () => 15,
      launch: async () => {
        launches += 1;
      },
      environment: () => ({ env: {}, cgroup: null, systemdRunAvailable: false }),
    });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function createApp(actor: unknown, accounts = { users: 1, instanceAdmins: 0 }) {
    const access: InstanceSettingsAccess = { get: async () => ({}), update: async () => ({}) };
    const service = new ConfigService({ instance: access, plugins: () => null, journal: () => journal, startup: () => restarter });
    const authentication: AuthenticationRouteDeps = {
      env: {},
      running: () => ({ deploymentMode: "local_trusted", exposure: "private", publicUrl: null, publicMcp: false }),
      accounts: async () => accounts,
      claimDirectory: dir,
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor as never;
      next();
    });
    app.use("/api", microvacConfigRoutes({} as never, { service, authentication, runs: { run: async () => null, isInstanceAdmin: async () => false } }));
    app.use(errorHandler);
    return app;
  }

  it("refuses a member that is not instance admin", async () => {
    const app = createApp(member);
    expect((await request(app).get("/api/microvac/config/authentication")).status).toBe(403);
    expect((await request(app).post("/api/microvac/config/authentication").send({ signUpDisabled: true })).status).toBe(403);
  });

  it("shows the state and the assistant connection prerequisites", async () => {
    const res = await request(createApp(admin)).get("/api/microvac/config/authentication");
    expect(res.status).toBe(200);
    expect(res.body.deploymentMode).toEqual({ value: "local_trusted", source: "file", envVar: null });
    expect(res.body.editable).toBe(true);
    expect(res.body.mcp).toEqual({
      available: false,
      prerequisites: [
        { id: "public_url", met: false },
        { id: "authenticated", met: false },
        { id: "instance_admin", met: false },
      ],
    });
  });

  it("switches to authenticated in one config.json change under the safety net, journaled, with a board claim link", async () => {
    const res = await request(createApp(admin))
      .post("/api/microvac/config/authentication")
      .send({ deploymentMode: "authenticated", publicUrl: "http://localhost:3190" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("applied");
    expect(res.body.changes.map((change: { key: string }) => change.key).sort()).toEqual([
      "startup.auth.baseUrlMode",
      "startup.auth.publicBaseUrl",
      "startup.server.deploymentMode",
    ]);
    expect(res.body.boardClaimPath).toMatch(/^\/board-claim\/[0-9a-f]{48}\?code=[0-9a-f]{24}$/);
    expect(launches).toBe(1);
    expect((await restarter.state())?.phase).toBe("restarting");
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.server.deploymentMode).toBe("authenticated");
    expect(written.auth).toMatchObject({ baseUrlMode: "explicit", publicBaseUrl: "http://localhost:3190" });
    expect((await journal.list()).map((change) => change.actor)).toEqual([
      { type: "user", id: "admin" },
      { type: "user", id: "admin" },
      { type: "user", id: "admin" },
    ]);
    // The next server start adopts the challenge behind the link; the seed is read once.
    expect((await stat(path.join(dir, BOARD_CLAIM_SEED_FILENAME))).mode & 0o777).toBe(0o600);
    const seed = await takeBoardClaimSeed(dir);
    expect(res.body.boardClaimPath).toBe(`/board-claim/${seed!.token}?code=${seed!.code}`);
    expect(await takeBoardClaimSeed(dir)).toBeNull();
  });

  it("gives no board claim link once a real person is instance admin", async () => {
    const res = await request(createApp(admin, { users: 1, instanceAdmins: 1 }))
      .post("/api/microvac/config/authentication")
      .send({ deploymentMode: "authenticated" });
    expect(res.status).toBe(200);
    expect(res.body.boardClaimPath).toBeNull();
  });

  it("refuses the switch the server would not start with, and writes nothing", async () => {
    await writeFile(configPath, JSON.stringify(localFile({ auth: { disableSignUp: true } })));
    const res = await request(createApp(admin, { users: 0, instanceAdmins: 0 }))
      .post("/api/microvac/config/authentication")
      .send({ deploymentMode: "authenticated" });
    expect(res.status).toBe(409);
    expect(res.body.details?.code ?? res.body.code).toBe("auth_no_account");
    expect(launches).toBe(0);
    expect(await journal.list()).toEqual([]);
  });

  it("refuses an agent even with an instance admin's company", async () => {
    const agent = { type: "agent", agentId: "a1", companyId: "c1", runId: "run-1", source: "agent_jwt" };
    expect((await request(createApp(agent)).post("/api/microvac/config/authentication").send({ signUpDisabled: true })).status).toBe(403);
  });
});
