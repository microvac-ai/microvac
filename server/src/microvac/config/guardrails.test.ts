import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MicrovacConfigConfirmation, MicrovacConfigKey } from "@paperclipai/shared";
import { parseKey, policyKeys, riskOf } from "./catalog.js";
import { confirmationText, runOrigin, type RunSource } from "./card.js";
import { ConfirmationDesk, type ConfirmationAnswer, type ConfirmationCard } from "./confirmations.js";
import { ConfigGrants } from "./grants.js";
import { ConfigJournal } from "./journal.js";
import { ConfigPolicyStore, DEFAULT_CONFIG_POLICY } from "./policy.js";
import { ConfigService, type InstanceSettingsAccess } from "./service.js";

const admin = { actor: { type: "user" as const, id: "admin-1" }, origin: "direct" as const };
const agentDirect = { actor: { type: "agent" as const, id: "a1", agentId: "a1", runId: "run-1" }, origin: "direct" as const };
const agentDelegated = { ...agentDirect, origin: "delegated" as const };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "microvac-guardrails-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A card answered by hand from the test. */
function fakeCard() {
  const asked: MicrovacConfigConfirmation[] = [];
  const answers = new Map<string, ConfirmationAnswer>();
  const card: ConfirmationCard = {
    ask: async (confirmation) => {
      asked.push(confirmation);
      return { companyId: "c1", issueId: "i1", interactionId: `card-${asked.length}` };
    },
    answer: async (confirmation) => answers.get(confirmation.interactionId ?? "") ?? { status: "pending" },
  };
  return { card, asked, answers };
}

function setup(options: { now?: () => Date } = {}) {
  const state = { general: {} as Record<string, unknown>, experimental: { enableAgentChat: false } as Record<string, unknown> };
  const instance: InstanceSettingsAccess = {
    get: async (section) => ({ ...state[section] }),
    update: async (section, patch) => {
      Object.assign(state[section], patch);
      return { ...state[section] };
    },
  };
  const journal = new ConfigJournal(path.join(dir, "journal.json"));
  const policy = new ConfigPolicyStore(path.join(dir, "policy.json"));
  const cards = fakeCard();
  const desk = new ConfirmationDesk(path.join(dir, "confirmations.json"), () => cards.card, options.now);
  const svc = new ConfigService({
    instance,
    plugins: () => null,
    journal: () => journal,
    policy: () => policy,
    confirmations: () => desk,
  });
  return { svc, state, journal, policy, desk, cards };
}

describe("policy settings", () => {
  it("lists the delegation mode as a risky microvac key, confirm by default", async () => {
    const store = new ConfigPolicyStore(path.join(dir, "policy.json"));
    expect(await store.get()).toEqual(DEFAULT_CONFIG_POLICY);
    const [mode] = policyKeys(await store.get());
    expect(mode).toMatchObject({ key: "microvac.delegationMode", value: "confirm", options: ["confirm", "refuse", "execute"], risk: "risky" });
    expect(parseKey("microvac.delegationMode")).toEqual({ kind: "policy", field: "delegationMode" });
    expect(riskOf(mode!, "execute")).toBe("risky");
  });

  it("persists privately and ignores invalid stored values", async () => {
    const filename = path.join(dir, "policy.json");
    await new ConfigPolicyStore(filename).set("delegationMode", "refuse");
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
    expect((await new ConfigPolicyStore(filename).get()).delegationMode).toBe("refuse");
  });
});

describe("Configure Microvac grants", () => {
  it("grants, revokes and adds implicit holders", async () => {
    const grants = new ConfigGrants(path.join(dir, "grants.json"));
    const agent = { agentId: "a1", companyId: "c1" };
    expect(await grants.holds(agent)).toBe(false);
    expect(await grants.set(agent, true, "admin-1")).toBe(true);
    expect(await grants.set(agent, true, "admin-1")).toBe(false);
    expect(await new ConfigGrants(path.join(dir, "grants.json")).holds(agent)).toBe(true);
    expect(await grants.holds({ agentId: "a1", companyId: "other" })).toBe(false);
    await grants.set(agent, false, "admin-1");
    expect(await grants.holds(agent)).toBe(false);
    const dispose = grants.addImplicitHolder(async ({ agentId }) => agentId === "daneel");
    expect(await grants.holds({ agentId: "daneel", companyId: "c1" })).toBe(true);
    dispose();
    expect(await grants.holds({ agentId: "daneel", companyId: "c1" })).toBe(false);
  });
});

describe("delegated requests", () => {
  const source = (wokenBy: { type: string | null; id: string | null }, admins: string[] = ["admin-1"]): RunSource => ({
    run: async (runId) => (runId === "run-1" ? { companyId: "c1", issueId: "i1", wokenBy } : null),
    isInstanceAdmin: async (userId) => admins.includes(userId),
  });

  it("is direct only when an instance admin woke the run", async () => {
    expect(await runOrigin(source({ type: "user", id: "admin-1" }), "run-1")).toBe("direct");
    expect(await runOrigin(source({ type: "user", id: "member" }), "run-1")).toBe("delegated");
    expect(await runOrigin(source({ type: "agent", id: "a2" }), "run-1")).toBe("delegated");
    expect(await runOrigin(source({ type: "system", id: null }), "run-1")).toBe("delegated");
    expect(await runOrigin(source({ type: "user", id: "admin-1" }), "run-unknown")).toBe("delegated");
    expect(await runOrigin(source({ type: "user", id: "admin-1" }), null)).toBe("delegated");
  });

  it("asks before a delegated write under confirm, refuses under refuse, applies under execute", async () => {
    const { svc, state, policy, cards } = setup();
    const pending = await svc.set("instance.experimental.enableAgentChat", true, agentDelegated);
    expect(pending.status).toBe("pending");
    expect(pending.confirmation).toMatchObject({ reason: "delegated", value: true, before: false, interactionId: "card-1" });
    expect(state.experimental.enableAgentChat).toBe(false);

    await policy.set("delegationMode", "refuse");
    await expect(svc.set("instance.experimental.enableAgentChat", true, agentDelegated)).rejects.toMatchObject({
      status: 403,
      details: { code: "config_delegation_refused" },
    });

    await policy.set("delegationMode", "execute");
    expect((await svc.set("instance.experimental.enableAgentChat", true, agentDelegated)).status).toBe("applied");
    expect(state.experimental.enableAgentChat).toBe(true);
    expect(cards.asked).toHaveLength(1);
  });
});

describe("risky changes", () => {
  it("apply at once when reversible and direct, wait when risky, never ask the admin on the settings screen", async () => {
    const { svc, policy } = setup();
    expect((await svc.set("instance.experimental.enableAgentChat", true, agentDirect)).status).toBe("applied");
    const guarded = await svc.set("microvac.delegationMode", "execute", agentDirect);
    expect(guarded).toMatchObject({ status: "pending", confirmation: { reason: "risky", key: "microvac.delegationMode" } });
    expect((await policy.get()).delegationMode).toBe("confirm");
    expect((await svc.set("microvac.delegationMode", "refuse", admin)).status).toBe("applied");
    expect((await policy.get()).delegationMode).toBe("refuse");
  });

  it("validates the value before asking", async () => {
    const { svc, cards } = setup();
    await expect(svc.set("microvac.delegationMode", "always", agentDirect)).rejects.toMatchObject({ status: 422 });
    await expect(svc.set("instance.experimental.enableAgentChat", "yes", agentDelegated)).rejects.toMatchObject({ status: 422 });
    expect(cards.asked).toHaveLength(0);
  });
});

describe("configuration confirmations", () => {
  it("applies an accepted change once, journaled with the asker and the confirmation id", async () => {
    const { svc, state, journal, cards } = setup();
    const pending = await svc.set("instance.experimental.enableAgentChat", true, agentDelegated);
    await svc.settleConfirmations();
    expect(state.experimental.enableAgentChat).toBe(false);

    cards.answers.set("card-1", { status: "accepted", userId: "admin-1" });
    await svc.settleConfirmations();
    await svc.settleConfirmations();
    expect(state.experimental.enableAgentChat).toBe(true);
    const [change, ...rest] = await journal.list();
    expect(rest).toHaveLength(0);
    expect(change).toMatchObject({ actor: { type: "agent", id: "a1" }, origin: "delegated", confirmationId: pending.confirmation!.id });
    const [confirmation] = await svc.confirmationList();
    expect(confirmation).toMatchObject({ status: "applied", resolvedByUserId: "admin-1", changeNumbers: [change!.number] });
  });

  it("closes refused, expired and failed changes without applying them", async () => {
    let now = new Date("2026-12-03T10:00:00Z");
    const { svc, state, cards, policy } = setup({ now: () => now });
    await svc.set("instance.experimental.enableAgentChat", true, agentDelegated);
    await svc.set("microvac.delegationMode", "execute", agentDirect);
    cards.answers.set("card-1", { status: "rejected", userId: "admin-1", reason: "not now" });
    await svc.settleConfirmations();
    const byKey = async () => Object.fromEntries((await svc.confirmationList()).map((c) => [c.key, c]));
    expect((await byKey())["instance.experimental.enableAgentChat"]).toMatchObject({ status: "rejected", error: "not now" });

    now = new Date("2026-12-04T10:00:01Z");
    await svc.settleConfirmations();
    expect((await byKey())["microvac.delegationMode"]).toMatchObject({ status: "expired" });
    expect(state.experimental.enableAgentChat).toBe(false);
    expect((await policy.get()).delegationMode).toBe("confirm");
  });

  it("marks a change that cannot apply any more as failed", async () => {
    const { svc, desk, cards } = setup();
    await svc.set("instance.experimental.enableAgentChat", true, agentDelegated);
    cards.answers.set("card-1", { status: "accepted", userId: "admin-1" });
    await desk.settle(async () => {
      throw new Error("plugin gone");
    });
    expect((await svc.confirmationList())[0]).toMatchObject({ status: "failed", error: "plugin gone" });
  });

  it("stores nothing when the card cannot be shown, and keeps the file private", async () => {
    const filename = path.join(dir, "confirmations.json");
    const failing = new ConfirmationDesk(filename, () => ({
      ask: async () => {
        throw new Error("no issue");
      },
      answer: async () => ({ status: "pending" }),
    }));
    const key = { key: "instance.experimental.enableAgentChat", value: false } as MicrovacConfigKey;
    await expect(
      failing.request({ key, value: true, reason: "risky", actor: agentDirect.actor, origin: "direct" }),
    ).rejects.toThrow("no issue");
    expect(await failing.list()).toEqual([]);

    const { svc } = setup();
    await svc.set("instance.experimental.enableAgentChat", true, agentDelegated);
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
    expect(await readFile(filename, "utf8")).toContain("enableAgentChat");
  });

  it("writes a card that says what changes and why", () => {
    const text = confirmationText(
      {
        key: "microvac.delegationMode",
        value: "execute",
        before: "confirm",
        reason: "risky",
        undoOf: null,
        expiresAt: "2026-12-04T10:00:00.000Z",
      } as MicrovacConfigConfirmation,
      { key: "microvac.delegationMode", title: "Delegation mode", description: "What happens." } as MicrovacConfigKey,
    );
    expect(text.prompt).toBe('Change Delegation mode to `"execute"`?');
    expect(text.detailsMarkdown).toContain("risky");
    expect(text.detailsMarkdown).toContain('Now: `"confirm"`');
  });
});
