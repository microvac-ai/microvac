import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type Db,
  agents,
  budgetPolicies,
  companies,
  createDb,
  hermesQuotaReadings,
  heartbeatRuns,
  runQuotaShares,
} from "@paperclipai/db";
import { startEmbeddedPostgresTestDatabase } from "@paperclipai/db/test-embedded-postgres";

// The real binding spawns the Hermes CLI; every test injects a fake instead.
vi.mock("./adapter.js", () => ({ hermesQuotaAdapter: null }));

import type { HermesQuotaAdapter, HermesQuotaSnapshot } from "./adapter.js";
import {
  hermesAgentQuotaReadings,
  hermesQuotaReadFailure,
  hermesProviderForAgent,
  nextHermesQuotaPollAt,
  pollHermesQuotaReadings,
  reconcileHermesFleetProfiles,
  quotaWindowKindForHermesWindow,
  recordHermesRunQuota,
  upsertHermesQuotaSnapshot,
} from "./readings.js";
import { createQuotaBudgetWait } from "../../services/heartbeat/quota-budget-admission.js";

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: Db;

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("paperclip-hermes-quota-readings-");
  db = createDb(database.connectionString);
}, 90_000);
afterAll(async () => {
  await database?.cleanup();
});

function snapshot(input: {
  fetchedAt: Date;
  accounts: Array<{ provider: string; identity?: string | null; error?: string | null; windows?: Array<{ key: string; windowSec: number | null; usedPercent: number; resetsAt?: Date | null }> }>;
}): HermesQuotaSnapshot {
  return {
    version: 1,
    fetchedAt: input.fetchedAt.toISOString(),
    accounts: input.accounts.map((account) => ({
      provider: account.provider,
      identity: account.identity ?? null,
      plan: null,
      error: account.error ?? null,
      windows: (account.windows ?? []).map((w) => ({
        key: w.key,
        label: w.key,
        windowSec: w.windowSec,
        usedPercent: w.usedPercent,
        resetsAt: w.resetsAt ? w.resetsAt.toISOString() : null,
      })),
    })),
  } as unknown as HermesQuotaSnapshot;
}

/** Profiles come from a test-only `hermesHome` key, so each test owns its profile. */
function fakeAdapter(read: (profile: { hermesHome: string }) => HermesQuotaSnapshot | null = () => null) {
  const readSnapshot = vi.fn(async (profile: { hermesHome: string; hermesCommand: string }) => read(profile));
  const adapter: HermesQuotaAdapter = {
    profileForAgent: (config) => (typeof config.hermesHome === "string" ? { hermesHome: config.hermesHome, hermesCommand: "hermes" } : null),
    readSnapshot,
    parseSnapshot: (value) =>
      value && typeof value === "object" && Array.isArray((value as { accounts?: unknown }).accounts) ? (value as HermesQuotaSnapshot) : null,
    inferProviderFromModel: (model) => (model.startsWith("claude") ? "anthropic" : model.startsWith("gemini") ? "auto" : undefined),
  };
  return { adapter, readSnapshot };
}

async function makeCompany() {
  const companyId = randomUUID();
  await db.insert(companies).values({ id: companyId, name: `Hermes quota ${companyId}`, issuePrefix: companyId.slice(0, 4).toUpperCase() });
  return companyId;
}

async function makeAgent(companyId: string, adapterType: string, adapterConfig: Record<string, unknown>) {
  const [agent] = await db.insert(agents).values({ companyId, name: "Agent", adapterType, status: "idle", adapterConfig }).returning();
  return agent;
}

async function makePolicy(companyId: string, scopeType: "company" | "agent", scopeId: string, windowKind: "quota_5h" | "quota_weekly", amount: number) {
  await db.insert(budgetPolicies).values({ companyId, scopeType, scopeId, metric: "quota_percent", windowKind, amount });
}

describe("Hermes quota poll (ADR 0041)", () => {
  it("stays dormant while no hermes_local agent has a quota_percent policy", async () => {
    const companyId = await makeCompany();
    const home = `/profiles/${randomUUID()}`;
    await makeAgent(companyId, "hermes_local", { hermesHome: home });
    const claude = await makeAgent(companyId, "claude_local", {});
    await makePolicy(companyId, "agent", claude.id, "quota_5h", 80);

    expect(await nextHermesQuotaPollAt(db)).toBeNull();
    const { adapter, readSnapshot } = fakeAdapter();
    expect(await pollHermesQuotaReadings(db, adapter)).toEqual({ profiles: 0, read: 0, failed: 0, written: 0 });
    expect(readSnapshot).not.toHaveBeenCalled();
  });

  it("reads each profile once and upserts it for every company with a concerned agent on it", async () => {
    const home = `/profiles/${randomUUID()}`;
    const companyA = await makeCompany();
    const companyB = await makeCompany();
    const agentA = await makeAgent(companyA, "hermes_local", { hermesHome: home });
    await makePolicy(companyA, "agent", agentA.id, "quota_5h", 80);
    await makeAgent(companyB, "hermes_local", { hermesHome: home });
    await makeAgent(companyB, "hermes_local", { hermesHome: home });
    await makePolicy(companyB, "company", companyB, "quota_weekly", 60);
    expect(await nextHermesQuotaPollAt(db, 1_000)).toBe(1_000 + 5 * 60_000);

    const fetchedAt = new Date(Date.now() - 120_000);
    const { adapter, readSnapshot } = fakeAdapter((profile) => profile.hermesHome === home
      ? snapshot({
        fetchedAt,
        accounts: [
          { provider: "openai-codex", identity: "acct_1", windows: [
            { key: "5h", windowSec: 18_000, usedPercent: 42.5 },
            { key: "7d", windowSec: 604_800, usedPercent: 61 },
          ] },
          { provider: "anthropic", error: "token expired" },
        ],
      })
      : null);
    await pollHermesQuotaReadings(db, adapter);
    expect(readSnapshot.mock.calls.filter(([p]) => p.hermesHome === home)).toHaveLength(1);

    for (const companyId of [companyA, companyB]) {
      const rows = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId));
      expect(rows.map((r) => [r.provider, r.identity, r.windowKey, r.usedPercent, r.source]).sort()).toEqual([
        ["openai-codex", "acct_1", "5h", 42.5, "poll"],
        ["openai-codex", "acct_1", "7d", 61, "poll"],
      ]);
    }

    // A second pass updates the same rows; a failed read writes nothing.
    const later = new Date(fetchedAt.getTime() + 60_000);
    const second = fakeAdapter((profile) => profile.hermesHome === home
      ? snapshot({ fetchedAt: later, accounts: [{ provider: "openai-codex", identity: "acct_1", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 50 }] }] })
      : null);
    await pollHermesQuotaReadings(db, second.adapter);
    await pollHermesQuotaReadings(db, fakeAdapter(() => null).adapter);
    const rowsA = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyA));
    expect(rowsA).toHaveLength(2);
    expect(rowsA.find((r) => r.windowKey === "5h")).toMatchObject({ usedPercent: 50, fetchedAt: later });
  });

  it("reads a shared account once per pass and copies it to the other profiles, rotating the read profile", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1, 2].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome, model: "claude-sonnet-5" });
    await makePolicy(companyId, "company", companyId, "quota_5h", 70);
    const accounts = (anthropic: number, error: string | null = null) => [
      { provider: "anthropic", identity: "fp:shared", error, windows: error ? [] : [{ key: "5h", windowSec: 18_000, usedPercent: anthropic }] },
      { provider: "openai-codex", identity: "codex:shared", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 5 }] },
    ];
    const lastDirectReadAt = new Map<string, number>();
    const read = (anthropic: number, error: string | null = null) => {
      const result = fakeAdapter((profile) => homes.includes(profile.hermesHome) ? snapshot({ fetchedAt: new Date(), accounts: accounts(anthropic, error) }) : null);
      result.adapter.readIdentities = async (profile) => homes.includes(profile.hermesHome)
        ? [{ provider: "anthropic", identity: "fp:shared" }, { provider: "openai-codex", identity: "codex:shared" }]
        : null;
      return result;
    };
    const readHomes = (calls: Array<[{ hermesHome: string }]>) => calls.map(([p]) => p.hermesHome).filter((h) => homes.includes(h));

    // A missing probe forces every profile to be read directly.
    const first = read(10);
    delete first.adapter.readIdentities;
    await pollHermesQuotaReadings(db, first.adapter, new Date(), { lastDirectReadAt });
    expect(readHomes(first.readSnapshot.mock.calls).sort()).toEqual([...homes].sort());

    // Then one read per account per pass; the other profiles get a copy of it.
    const second = read(20);
    await pollHermesQuotaReadings(db, second.adapter, new Date(), { lastDirectReadAt });
    const secondRead = readHomes(second.readSnapshot.mock.calls);
    expect(secondRead).toHaveLength(1);
    const rows = await db.select().from(hermesQuotaReadings).where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.provider, "anthropic")));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.usedPercent)).toEqual([20, 20, 20]);

    // A rate-limited account is not retried on the other profiles in the same pass.
    const third = read(0, "Rate limited; retry after in 3m");
    await pollHermesQuotaReadings(db, third.adapter, new Date(), { lastDirectReadAt });
    const thirdRead = readHomes(third.readSnapshot.mock.calls);
    expect(thirdRead).toHaveLength(1);
    // The profile read is the one read least recently, so every profile is read in turn.
    expect(thirdRead[0]).not.toBe(secondRead[0]);
    const fourth = read(30);
    await pollHermesQuotaReadings(db, fourth.adapter, new Date(), { lastDirectReadAt });
    expect(new Set([secondRead[0], thirdRead[0], ...readHomes(fourth.readSnapshot.mock.calls)]).size).toBe(3);
  });

  it("propagates and clears a shared account failure for each profile", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    const profileAgents = await Promise.all(homes.map((hermesHome) => makeAgent(companyId, "hermes_local", { hermesHome })));
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    let failed = true;
    const { adapter, readSnapshot } = fakeAdapter((profile) => homes.includes(profile.hermesHome)
      ? snapshot({ fetchedAt: new Date(), accounts: [{ provider: "anthropic", identity: "shared", error: failed ? "private provider error" : null, windows: failed ? [] : [{ key: "5h", windowSec: 18_000, usedPercent: 20 }] }] })
      : null);
    adapter.readIdentities = async (profile) => homes.includes(profile.hermesHome) ? [{ provider: "anthropic", identity: "shared" }] : null;
    const lastDirectReadAt = new Map(homes.map((home, index) => [home, index + 1]));
    await pollHermesQuotaReadings(db, adapter, new Date(), { lastDirectReadAt });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(1);
    for (const agent of profileAgents) expect(hermesQuotaReadFailure(agent!, adapter)).toBe("account_failed");
    failed = false;
    await pollHermesQuotaReadings(db, adapter, new Date(), { lastDirectReadAt });
    for (const agent of profileAgents) expect(hermesQuotaReadFailure(agent!, adapter)).toBeNull();
  });

  it("attributes a shared account failure only to its provider", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    const profileAgents = await Promise.all(homes.map((hermesHome) => makeAgent(companyId, "hermes_local", { hermesHome, provider: "openai-codex" })));
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const { adapter } = fakeAdapter((profile) => homes.includes(profile.hermesHome) ? snapshot({ fetchedAt: new Date(), accounts: [
      { provider: "anthropic", identity: "a", error: "private error", windows: [] },
      { provider: "openai-codex", identity: "b", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 20 }] },
    ] }) : null);
    adapter.readIdentities = async (profile) => homes.includes(profile.hermesHome) ? [
      { provider: "anthropic", identity: "a" }, { provider: "openai-codex", identity: "b" },
    ] : null;
    await pollHermesQuotaReadings(db, adapter, new Date(), { lastDirectReadAt: new Map(homes.map((home, index) => [home, index + 1])) });
    for (const agent of profileAgents) {
      expect(hermesQuotaReadFailure(agent!, adapter)).toBeNull();
      expect(hermesQuotaReadFailure({ ...agent!, adapterConfig: { hermesHome: (agent!.adapterConfig as { hermesHome: string }).hermesHome, provider: "anthropic" } }, adapter)).toBe("account_failed");
    }
  });

  it("shares a successful account reading after an earlier profile reports an error", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1, 2].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    await upsertHermesQuotaSnapshot(db, {
      companyId, hermesHome: homes[2]!, source: "poll",
      snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts: [{ provider: "anthropic", identity: "shared", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }] }),
    });
    const { adapter } = fakeAdapter((profile) => {
      if (!homes.includes(profile.hermesHome)) return null;
      return snapshot({ fetchedAt: now, accounts: [{
        provider: "anthropic", identity: "shared", error: profile.hermesHome === homes[0] ? "unavailable" : null,
        windows: profile.hermesHome === homes[0] ? [] : [{ key: "5h", windowSec: 18_000, usedPercent: 70 }],
      }] });
    });
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map(homes.map((home, index) => [home, index + 1])) });
    const rows = await db.select().from(hermesQuotaReadings).where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.hermesHome, homes[2]!)));
    expect(rows[0]?.usedPercent).toBe(70);
  });

  it.each(["future", "invalid", "stale", "no windows"])("does not let a %s reading suppress another profile's valid read", async (invalidReading) => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    const accounts = [{ provider: "anthropic", identity: "shared", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 70 }] }];
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome: homes[1]!, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts }) });
    const { adapter, readSnapshot } = fakeAdapter((profile) => {
      if (!homes.includes(profile.hermesHome)) return null;
      if (profile.hermesHome !== homes[0]) return snapshot({ fetchedAt: new Date(now.getTime() - 1_000), accounts });
      const first = snapshot({ fetchedAt: new Date(now.getTime() + (invalidReading === "future" ? 3_600_000 : invalidReading === "stale" ? -86_400_000 : -1_000)), accounts });
      if (invalidReading === "invalid") first.fetchedAt = "not-a-date";
      if (invalidReading === "no windows") first.accounts[0]!.windows = [];
      return first;
    });
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map(homes.map((home, index) => [home, index + 1])) });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(2);
    const rows = await db.select().from(hermesQuotaReadings).where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.hermesHome, homes[1]!)));
    expect(rows[0]?.fetchedAt).toEqual(new Date(now.getTime() - 1_000));
  });

  it("reconciles idle profiles without a quota policy and honors shared-profile opt-outs", async () => {
    const companyId = await makeCompany();
    const idle = `/profiles/${randomUUID()}`;
    const shared = `/profiles/${randomUUID()}`;
    await makeAgent(companyId, "hermes_local", { hermesHome: idle });
    await makeAgent(companyId, "hermes_local", { hermesHome: shared });
    await makeAgent(companyId, "hermes_local", { hermesHome: shared, fleetSkills: false });
    const { adapter } = fakeAdapter();
    const ensureProfile = vi.fn(async (_config: Record<string, unknown>, _profile: { hermesHome: string; hermesCommand: string }) => {});
    adapter.ensureProfile = ensureProfile;
    await reconcileHermesFleetProfiles(db, adapter);
    const homes = ensureProfile.mock.calls.map((call) => (call[1] as { hermesHome: string }).hermesHome);
    expect(homes).toContain(idle);
    expect(homes).not.toContain(shared);
  });

  it("repairs a broken plugin link before reading a profile", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const os = await import("node:os");
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "quota-link-"));
    try {
      const home = path.join(root, "profile");
      const old = path.join(root, "old", "microvac-guard");
      const link = path.join(home, "plugins", "microvac-guard");
      await fs.mkdir(old, { recursive: true });
      await fs.mkdir(path.dirname(link), { recursive: true });
      await fs.symlink(old, link);
      await fs.rm(path.join(root, "old"), { recursive: true });
      const companyId = await makeCompany();
      const agent = await makeAgent(companyId, "hermes_local", { hermesHome: home });
      await makePolicy(companyId, "agent", agent.id, "quota_5h", 80);
      const { adapter } = fakeAdapter();
      adapter.readSnapshot = vi.fn(async (profile) => {
        if (profile.hermesHome !== home) return null;
        expect((await fs.stat(link)).isDirectory()).toBe(true);
        return snapshot({ fetchedAt: new Date(), accounts: [] });
      });
      const { ensureFleetLinks } = await import("@paperclipai/hermes-paperclip-adapter/server");
      Object.assign(adapter, { ensureProfile: (config: Record<string, unknown>, profile: { hermesHome: string }) => profile.hermesHome === home ? ensureFleetLinks(config, profile.hermesHome) : Promise.resolve([]) });
      await pollHermesQuotaReadings(db, adapter);
      expect((await fs.stat(link)).isDirectory()).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("copies the active account when a profile also has an obsolete identity", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    const account = (identity: string, usedPercent: number) => [{ provider: "anthropic", identity, windows: [{ key: "5h", windowSec: 18_000, usedPercent }] }];
    for (const hermesHome of homes) {
      await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 3_600_000), accounts: account("obsolete", 10) }) });
      await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts: account("active", 20) }) });
    }
    const { adapter, readSnapshot } = fakeAdapter((profile) => homes.includes(profile.hermesHome)
      ? snapshot({ fetchedAt: now, accounts: account("active", 30) }) : null);
    adapter.readIdentities = async () => [{ provider: "anthropic", identity: "active" }];
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map() });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(1);
    const rows = await db.select().from(hermesQuotaReadings).where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.identity, "active")));
    expect(rows.map((row) => row.usedPercent)).toEqual([30, 30]);
  });

  it("reads directly when the current identity differs from historical shared identities", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    const account = (identity: string) => [{ provider: "anthropic", identity, windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }];
    for (const hermesHome of homes) {
      await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts: account("old") }) });
    }
    const { adapter, readSnapshot } = fakeAdapter((profile) => homes.includes(profile.hermesHome)
      ? snapshot({ fetchedAt: now, accounts: account(profile.hermesHome === homes[0] ? "old" : "new") }) : null);
    adapter.readIdentities = async (profile) => homes.includes(profile.hermesHome)
      ? [{ provider: "anthropic", identity: profile.hermesHome === homes[0] ? "old" : "new" }] : null;
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map(homes.map((home, index) => [home, index + 1])) });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(2);
    const rows = await db.select().from(hermesQuotaReadings).where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.hermesHome, homes[1]!), eq(hermesQuotaReadings.identity, "new")));
    expect(rows).toHaveLength(1);
  });

  it("reads directly when the adapter cannot probe current identities", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    const accounts = [{ provider: "anthropic", identity: "formerly-shared", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }];
    for (const hermesHome of homes) {
      await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts }) });
    }
    const { adapter, readSnapshot } = fakeAdapter((profile) => homes.includes(profile.hermesHome) ? snapshot({ fetchedAt: now, accounts }) : null);
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map() });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(2);
  });

  it("reads directly when current identities cannot be established", async () => {
    const companyId = await makeCompany();
    const homes = [0, 1].map(() => `/profiles/${randomUUID()}`);
    for (const hermesHome of homes) await makeAgent(companyId, "hermes_local", { hermesHome });
    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    const now = new Date();
    const accounts = [{ provider: "anthropic", identity: "formerly-shared", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }];
    for (const hermesHome of homes) {
      await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts }) });
    }
    const { adapter, readSnapshot } = fakeAdapter(() => snapshot({ fetchedAt: now, accounts }));
    adapter.readIdentities = async () => null;
    await pollHermesQuotaReadings(db, adapter, now, { lastDirectReadAt: new Map() });
    expect(readSnapshot.mock.calls.filter(([profile]) => homes.includes(profile.hermesHome))).toHaveLength(2);
  });

  it("uses each account's measurement time when a snapshot mixes cached and fresh readings", async () => {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const now = new Date();
    const earlier = new Date(now.getTime() - 60_000);
    const stale = new Date(now.getTime() - 120_000);
    const accounts = (usedPercent: number) => ["cached", "fresh"].map((identity) => ({
      provider: "anthropic", identity, windows: [{ key: "5h", windowSec: 18_000, usedPercent }],
    }));
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: earlier, accounts: accounts(30) }) });
    const mixed = snapshot({ fetchedAt: now, accounts: accounts(90) });
    mixed.accounts = mixed.accounts.map((account) => ({
      ...account, fetchedAt: account.identity === "cached" ? stale.toISOString() : now.toISOString(),
    }));
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "run", snapshot: mixed });
    const rows = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId));
    expect(rows.find((row) => row.identity === "cached")).toMatchObject({ usedPercent: 30, fetchedAt: earlier });
    expect(rows.find((row) => row.identity === "fresh")).toMatchObject({ usedPercent: 90, fetchedAt: now });
  });

  it("does not invent a measurement time when a snapshot timestamp is invalid", async () => {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const now = new Date();
    const reading = snapshot({ fetchedAt: now, accounts: [{ provider: "anthropic", identity: "account", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }] });
    reading.fetchedAt = "invalid";
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading, now });
    expect(await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId))).toHaveLength(0);
  });

  it("rejects future-dated account readings instead of extending their freshness", async () => {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const now = new Date();
    const future = new Date(now.getTime() + 3_600_000);
    const reading = snapshot({ fetchedAt: now, accounts: [{ provider: "anthropic", identity: "account", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 10 }] }] });
    reading.accounts[0]!.fetchedAt = future.toISOString();
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading, now });
    const rows = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId));
    expect(rows).toHaveLength(0);
  });

  it("never lets an older snapshot overwrite a newer reading", async () => {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const now = new Date();
    const window = (usedPercent: number) => [{ provider: "anthropic", windows: [{ key: "5h", windowSec: 18_000, usedPercent }] }];
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: now, accounts: window(30) }) });
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "run", snapshot: snapshot({ fetchedAt: new Date(now.getTime() - 60_000), accounts: window(10) }) });
    const rows = await db.select().from(hermesQuotaReadings).where(eq(hermesQuotaReadings.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ usedPercent: 30, source: "poll", identity: null });
  });
});

describe("Hermes provider and window mapping", () => {
  const { adapter } = fakeAdapter();
  it("uses the explicit provider, else the model's inferred one, else none", () => {
    expect(hermesProviderForAgent({ provider: "openai-codex", model: "claude-x" }, adapter)).toBe("openai-codex");
    expect(hermesProviderForAgent({ provider: "auto", model: "claude-sonnet" }, adapter)).toBe("anthropic");
    expect(hermesProviderForAgent({ model: "gemini-pro" }, adapter)).toBeNull();
    expect(hermesProviderForAgent({}, adapter)).toBeNull();
  });
  it("maps 5h/7d keys, else the window length, to policy windows", () => {
    expect(quotaWindowKindForHermesWindow("5h", null)).toBe("quota_5h");
    expect(quotaWindowKindForHermesWindow("7d", null)).toBe("quota_weekly");
    expect(quotaWindowKindForHermesWindow("17000s", 17_000)).toBe("quota_5h");
    expect(quotaWindowKindForHermesWindow("monthly", 2_592_000)).toBeNull();
  });
});

describe("quota budget admission for hermes_local agents (ADR 0041)", () => {
  async function seedRun(companyId: string, agentId: string) {
    const [run] = await db.insert(heartbeatRuns).values({
      companyId, agentId, status: "running", invocationSource: "automation", triggerDetail: "system",
    }).returning();
    return run;
  }

  function makeDeps(hermesQuota: HermesQuotaAdapter) {
    return {
      setRunStatusIfRunning: vi.fn(async (_id: string, _status: "cancelled", _patch: unknown) => ({ updated: true, run: undefined })),
      setWakeupStatus: vi.fn(async () => undefined),
      appendRunEvent: vi.fn(async () => undefined),
      scheduleBoundedRetryForRun: vi.fn(async () => ({ outcome: "scheduled" })),
      releaseIssueExecutionAndPromote: vi.fn(async () => undefined),
      finalizeAgentStatus: vi.fn(async () => undefined),
      hermesQuota,
    };
  }

  async function admit(agentId: string, hermesQuota: HermesQuotaAdapter) {
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const run = await seedRun(agent.companyId, agent.id);
    const deps = makeDeps(hermesQuota);
    const deferred = await createQuotaBudgetWait(db, deps as never).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: false, conversation: false });
    const call = deps.setRunStatusIfRunning.mock.calls[0] as unknown as [string, string, { error: string; resultJson: { quotaBudgetWait: Record<string, unknown> } }] | undefined;
    return { deferred, wait: call?.[2].resultJson.quotaBudgetWait ?? null, error: call?.[2].error ?? null };
  }

  async function hermesFixture(threshold: number) {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const agent = await makeAgent(companyId, "hermes_local", { hermesHome, provider: "openai-codex" });
    await makePolicy(companyId, "agent", agent.id, "quota_5h", threshold);
    return { companyId, hermesHome, agentId: agent.id };
  }

  const reading = (provider: string, usedPercent: number, fetchedAt: Date, resetsAt: Date) =>
    snapshot({ fetchedAt, accounts: [{ provider, identity: "acct", windows: [{ key: "5h", windowSec: 18_000, usedPercent, resetsAt }] }] });

  it("admits under the threshold and holds at it until the window resets", async () => {
    const { adapter } = fakeAdapter();
    const { companyId, hermesHome, agentId } = await hermesFixture(70);
    const resetsAt = new Date(Date.now() + 3 * 3_600_000);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 40, new Date(), resetsAt) });
    expect((await admit(agentId, adapter)).deferred).toBe(false);

    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 75, new Date(), resetsAt) });
    const over = await admit(agentId, adapter);
    expect(over.deferred).toBe(true);
    expect(over.wait).toMatchObject({ reason: "quota_budget_at_threshold", windowKind: "quota_5h", resetsAt: resetsAt.toISOString() });
  });

  it("holds fail-closed on a reading older than 15 minutes", async () => {
    const { adapter } = fakeAdapter();
    const { companyId, hermesHome, agentId } = await hermesFixture(70);
    const old = new Date(Date.now() - 16 * 60_000);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 10, old, new Date(Date.now() + 3_600_000)) });
    const held = await admit(agentId, adapter);
    expect(held.deferred).toBe(true);
    expect(held.wait).toMatchObject({ reason: "quota_budget_stale" });

    // 14 minutes old is still fresh (the AI connection collector's 10 minutes does not apply).
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 10, new Date(Date.now() - 14 * 60_000), new Date(Date.now() + 3_600_000)) });
    expect((await admit(agentId, adapter)).deferred).toBe(false);
  });

  it("holds on an existing future-dated reading and recovers after a valid reading", async () => {
    const { adapter } = fakeAdapter();
    const { companyId, hermesHome, agentId } = await hermesFixture(70);
    const resetsAt = new Date(Date.now() + 3_600_000);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 10, new Date(), resetsAt) });
    await db.update(hermesQuotaReadings).set({ fetchedAt: new Date(Date.now() + 3_600_000) }).where(eq(hermesQuotaReadings.companyId, companyId));
    expect((await admit(agentId, adapter)).deferred).toBe(true);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("openai-codex", 10, new Date(), resetsAt) });
    expect((await admit(agentId, adapter)).deferred).toBe(false);
  });

  it("reports an account read failure only for the affected provider at admission", async () => {
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const anthropic = await makeAgent(companyId, "hermes_local", { hermesHome, provider: "anthropic" });
    const codex = await makeAgent(companyId, "hermes_local", { hermesHome, provider: "openai-codex" });
    await makePolicy(companyId, "company", companyId, "quota_5h", 70);
    const { adapter } = fakeAdapter((profile) => profile.hermesHome === hermesHome ? snapshot({ fetchedAt: new Date(), accounts: [
      { provider: "anthropic", identity: "a", error: "private provider detail" },
    ] }) : null);
    await pollHermesQuotaReadings(db, adapter);
    const failed = await admit(anthropic.id, adapter);
    const missing = await admit(codex.id, adapter);
    expect(failed.deferred).toBe(true);
    expect(missing.deferred).toBe(true);
    expect(failed.error).toContain("an account quota request failed");
    expect(failed.error).not.toContain("private provider detail");
    expect(missing.error).toContain("no reading from Hermes");
    expect(missing.error).not.toContain("an account quota request failed");
  });

  it("holds when the only reading is for another provider or another profile", async () => {
    const { adapter } = fakeAdapter();
    const { companyId, hermesHome, agentId } = await hermesFixture(70);
    const resetsAt = new Date(Date.now() + 3_600_000);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: reading("anthropic", 10, new Date(), resetsAt) });
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome: `${hermesHome}-other`, source: "poll", snapshot: reading("openai-codex", 10, new Date(), resetsAt) });
    const held = await admit(agentId, adapter);
    expect(held.deferred).toBe(true);
    expect(held.wait).toMatchObject({ reason: "quota_budget_unknown" });
  });

  it("with no known provider, the strictest account of the profile decides", async () => {
    const { adapter } = fakeAdapter();
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const agent = await makeAgent(companyId, "hermes_local", { hermesHome });
    const resetsAt = new Date(Date.now() + 3_600_000);
    await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, source: "poll", snapshot: snapshot({ fetchedAt: new Date(), accounts: [
      { provider: "anthropic", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 20, resetsAt }] },
      { provider: "openai-codex", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 90, resetsAt }] },
    ] }) });
    const readings = await hermesAgentQuotaReadings(db, agent, new Date(), { adapter });
    expect(readings).toEqual([expect.objectContaining({ windowKind: "quota_5h", usedPercent: 90 })]);
  });
});

describe("recordHermesRunQuota (ADR 0041)", () => {
  it("writes one share per account window, upserts the end reading, and is idempotent", async () => {
    const { adapter } = fakeAdapter();
    const companyId = await makeCompany();
    const hermesHome = `/profiles/${randomUUID()}`;
    const agent = await makeAgent(companyId, "hermes_local", { hermesHome });
    const [run] = await db.insert(heartbeatRuns).values({
      companyId, agentId: agent.id, status: "succeeded", invocationSource: "automation", triggerDetail: "system",
    }).returning();
    const startAt = new Date(Date.now() - 10 * 60_000);
    const endAt = new Date();
    const resultJson = {
      microvacQuota: {
        start: snapshot({ fetchedAt: startAt, accounts: [{ provider: "openai-codex", identity: null, windows: [
          { key: "5h", windowSec: 18_000, usedPercent: 40 },
          { key: "7d", windowSec: 604_800, usedPercent: 60 },
        ] }] }),
        end: snapshot({ fetchedAt: endAt, accounts: [{ provider: "openai-codex", identity: null, windows: [
          { key: "5h", windowSec: 18_000, usedPercent: 47 },
          { key: "7d", windowSec: 604_800, usedPercent: 61 },
        ] }, { provider: "anthropic", identity: "org_1", windows: [{ key: "5h", windowSec: 18_000, usedPercent: 5 }] }] }),
      },
    };
    const input = { id: run.id, companyId, agentId: agent.id, resultJson };

    expect(await recordHermesRunQuota(db, input, agent, { adapter })).toEqual({ shares: 3, readings: 3 });
    expect(await recordHermesRunQuota(db, input, agent, { adapter })).toEqual({ shares: 3, readings: 3 });

    const shares = await db.select().from(runQuotaShares).where(eq(runQuotaShares.runId, run.id));
    expect(shares.map((s) => [s.provider, s.identity, s.windowKey, s.startPercent, s.endPercent]).sort()).toEqual([
      ["anthropic", "org_1", "5h", null, 5],
      ["openai-codex", null, "5h", 40, 47],
      ["openai-codex", null, "7d", 60, 61],
    ]);
    const readings = await db.select().from(hermesQuotaReadings)
      .where(and(eq(hermesQuotaReadings.companyId, companyId), eq(hermesQuotaReadings.hermesHome, hermesHome)));
    expect(readings).toHaveLength(3);
    expect(readings.every((r) => r.source === "run" && r.fetchedAt.getTime() === endAt.getTime())).toBe(true);
  });

  it("ignores other adapters and runs without readings", async () => {
    const { adapter } = fakeAdapter();
    const companyId = await makeCompany();
    const agent = await makeAgent(companyId, "hermes_local", { hermesHome: "/profiles/none" });
    const input = { id: randomUUID(), companyId, agentId: agent.id, resultJson: { summary: "done" } };
    expect(await recordHermesRunQuota(db, input, agent, { adapter })).toEqual({ shares: 0, readings: 0 });
    expect(await recordHermesRunQuota(db, { ...input, resultJson: { microvacQuota: { end: snapshot({ fetchedAt: new Date(), accounts: [] }) } } },
      { adapterType: "claude_local", adapterConfig: {} }, { adapter })).toEqual({ shares: 0, readings: 0 });
  });
});
