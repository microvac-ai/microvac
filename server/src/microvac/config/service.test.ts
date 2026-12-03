import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import { instanceKeys, matchKeys, parseKey, pluginKeys, riskOf } from "./catalog.js";
import { ConfigJournal } from "./journal.js";
import { ConfigService, diffKeys, secretsSentIn, setAt, type InstanceSettingsAccess } from "./service.js";
import type { PluginSettings } from "../settings/plugin-settings.js";

const user = { actor: { type: "user" as const, id: "admin-1" }, origin: "direct" as const };

function plugin(overrides: Partial<MicrovacPluginSettings> = {}): MicrovacPluginSettings {
  return {
    id: "abc123",
    name: "@microvac/plugin-push-notifications",
    displayName: "Push notifications",
    description: "Sends web push notifications.",
    version: "1.0.0",
    source: "bundled",
    trustLevel: "official",
    integrity: null,
    lastError: null,
    disabled: false,
    restartRequired: false,
    config: { subject: "mailto:a@example.com", retries: 2 },
    secretsSet: [],
    schema: {
      type: "object",
      fields: [
        { key: "subject", node: { type: "string", description: "VAPID subject" } },
        { key: "retries", node: { type: "number", default: 3 } },
        { key: "token", node: { type: "string", secret: true, description: "API token" } },
      ],
    },
    ...overrides,
  } as MicrovacPluginSettings;
}

function fakeInstance(initial: { general: Record<string, unknown>; experimental: Record<string, unknown> }) {
  const state = structuredClone(initial);
  const access: InstanceSettingsAccess = {
    get: async (section) => structuredClone(state[section]),
    update: async (section, patch) => {
      Object.assign(state[section], patch);
      return structuredClone(state[section]);
    },
  };
  return { state, access };
}

function fakePlugins(initial: MicrovacPluginSettings) {
  let current = structuredClone(initial);
  let file: Record<string, unknown> = { ...(initial.config as Record<string, unknown>), token: "s3cret" };
  const settings = {
    list: () => [structuredClone(current)],
    get: (id: string) => {
      if (id !== current.id) throw new Error("unknown");
      return structuredClone(current);
    },
    fileConfig: () => structuredClone(file),
    update: async (_id: string, config: Record<string, unknown>) => {
      file = config;
      const { token, ...visible } = config;
      current = { ...current, config: visible, secretsSet: token ? ["token"] : [] };
      return structuredClone(current);
    },
    setDisabled: async (_id: string, disabled: boolean) => {
      current = { ...current, disabled };
      return structuredClone(current);
    },
  };
  return { settings: settings as unknown as PluginSettings, file: () => file };
}

describe("configuration catalog", () => {
  it("parses key ids", () => {
    expect(parseKey("instance.experimental.enableAgentChat")).toEqual({
      kind: "instance",
      section: "experimental",
      field: "enableAgentChat",
    });
    expect(parseKey("plugins.abc.config.a.b")).toEqual({ kind: "plugin-config", pluginId: "abc", path: ["a", "b"] });
    expect(parseKey("plugins.abc.disabled")).toEqual({ kind: "plugin-disabled", pluginId: "abc" });
    expect(parseKey("nope")).toBeNull();
  });

  it("lists instance keys with descriptions, types and values", () => {
    const keys = instanceKeys("experimental", { enableAgentChat: true });
    const chat = keys.find((key) => key.key === "instance.experimental.enableAgentChat");
    expect(chat).toMatchObject({ type: "boolean", value: true, scope: "instance", risk: "reversible", secret: false });
    const builtIns = keys.find((key) => key.key === "instance.experimental.enableBuiltInAgents");
    expect(builtIns?.title).toBeTruthy();
    expect(builtIns?.description).toBeTruthy();
    expect(keys.some((key) => key.key === "instance.experimental.enableApps")).toBe(false);
    const general = instanceKeys("general", {});
    expect(general.find((key) => key.key === "instance.general.censorUsernameInLogs")?.description).toMatch(/username/);
  });

  it("lists plugin keys without secret values", () => {
    const keys = pluginKeys(plugin({ secretsSet: ["token"] }));
    expect(keys.map((key) => key.key)).toEqual([
      "plugins.abc123.disabled",
      "plugins.abc123.config.subject",
      "plugins.abc123.config.retries",
      "plugins.abc123.config.token",
    ]);
    const token = keys.find((key) => key.key.endsWith("token"));
    expect(token).toMatchObject({ secret: true, value: "set", risk: "risky" });
    expect(keys[0]).toMatchObject({ value: false, risk: "risky" });
    expect(keys.find((key) => key.key.endsWith("retries"))).toMatchObject({ value: 2, default: 3, type: "number" });
  });

  it("decides risk on the server", () => {
    expect(riskOf({ key: "plugins.x.disabled", scope: "plugin", secret: false }, true)).toBe("risky");
    expect(riskOf({ key: "plugins.x.disabled", scope: "plugin", secret: false }, false)).toBe("reversible");
    expect(riskOf({ key: "startup.port", scope: "startup", secret: false }, 1)).toBe("risky");
  });

  it("matches every word of a query", () => {
    const keys = pluginKeys(plugin());
    expect(matchKeys(keys, "VAPID subject").map((key) => key.key)).toEqual(["plugins.abc123.config.subject"]);
    expect(matchKeys(keys, "")).toHaveLength(keys.length);
  });
});

describe("configuration journal", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-journal-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("numbers changes, persists them privately and keeps numbering after a reload", async () => {
    const filename = path.join(dir, "journal.json");
    const journal = new ConfigJournal(filename);
    const base = { scope: "instance" as const, ...user, confirmationId: null, undoOf: null, undoable: true };
    const [first, second] = await journal.append([
      { ...base, key: "a", before: 1, after: 2 },
      { ...base, key: "b", before: 1, after: 2 },
    ]);
    expect([first?.number, second?.number]).toEqual([1, 2]);
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
    const reloaded = new ConfigJournal(filename);
    const [third] = await reloaded.append([{ ...base, key: "c", before: null, after: true }]);
    expect(third?.number).toBe(3);
    expect((await reloaded.list()).map((change) => change.number)).toEqual([3, 2, 1]);
    expect((await reloaded.list({ before: 3, limit: 1 })).map((change) => change.number)).toEqual([2]);
    expect(await reloaded.get(2)).toMatchObject({ key: "b" });
  });
});

describe("config service", () => {
  let dir: string;
  let journal: ConfigJournal;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-config-"));
    journal = new ConfigJournal(path.join(dir, "journal.json"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function service(options: { hidden?: string[] } = {}) {
    const instance = fakeInstance({ general: { censorUsernameInLogs: false }, experimental: { enableAgentChat: false } });
    const plugins = fakePlugins(plugin());
    const activity: string[][] = [];
    const svc = new ConfigService({
      instance: instance.access,
      plugins: () => plugins.settings,
      journal: () => journal,
      pluginSkill: () => "Use subject for the VAPID contact.",
      hiddenSettings: () => new Set(options.hidden ?? []),
      recordActivity: async (_actor, keys) => {
        activity.push(keys);
      },
    });
    return { svc, instance, plugins, activity };
  }

  it("describes keys with the skills of their plugins", async () => {
    const { svc } = service();
    const described = await svc.describe("vapid");
    expect(described.keys.map((key) => key.key)).toEqual(["plugins.abc123.config.subject"]);
    expect(described.skills).toEqual([
      { pluginId: "abc123", pluginName: "@microvac/plugin-push-notifications", skill: "Use subject for the VAPID contact." },
    ]);
  });

  it("reads values and reports unknown keys", async () => {
    const { svc } = service();
    const read = await svc.read(["instance.experimental.enableAgentChat", "plugins.abc123.config.token", "nope"]);
    expect(read).toEqual({
      values: { "instance.experimental.enableAgentChat": false, "plugins.abc123.config.token": "unset" },
      unknown: ["nope"],
    });
  });

  it("sets an instance key, journals it with before and after, then undoes it", async () => {
    const { svc, instance, activity } = service();
    const set = await svc.set("instance.experimental.enableAgentChat", true, user);
    expect(set.status).toBe("applied");
    expect(set.changes[0]).toMatchObject({ number: 1, before: false, after: true, undoable: true, origin: "direct" });
    expect(instance.state.experimental.enableAgentChat).toBe(true);
    expect(activity).toEqual([["instance.experimental.enableAgentChat"]]);

    const again = await svc.set("instance.experimental.enableAgentChat", true, user);
    expect(again).toMatchObject({ status: "unchanged", changes: [] });

    const undone = await svc.undo(1, user);
    expect(undone.changes[0]).toMatchObject({ number: 2, before: true, after: false, undoOf: 1 });
    expect(instance.state.experimental.enableAgentChat).toBe(false);
  });

  it("validates instance values against the upstream schema", async () => {
    const { svc } = service();
    await expect(svc.set("instance.experimental.enableAgentChat", "yes", user)).rejects.toMatchObject({ status: 422 });
    await expect(svc.set("instance.general.nope", 1, user)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses operator-managed keys", async () => {
    const { svc } = service({ hidden: ["instance.experimental", "instance.cordis-plugins"] });
    await expect(svc.set("instance.experimental.enableAgentChat", true, user)).rejects.toMatchObject({ status: 403 });
    await expect(svc.set("plugins.abc123.config.retries", 4, user)).rejects.toMatchObject({ status: 403 });
  });

  it("sets a plugin field, keeping the secrets microvac.yml holds", async () => {
    const { svc, plugins } = service();
    const set = await svc.set("plugins.abc123.config.retries", 5, user);
    expect(set.changes[0]).toMatchObject({ key: "plugins.abc123.config.retries", before: 2, after: 5 });
    expect(plugins.file()).toEqual({ subject: "mailto:a@example.com", retries: 5, token: "s3cret" });
    await svc.undo(set.changes[0]!.number, user);
    expect(plugins.file().retries).toBe(2);
  });

  it("disables a plugin and never takes a secret's value", async () => {
    const { svc } = service();
    const off = await svc.set("plugins.abc123.disabled", true, user);
    expect(off.changes[0]).toMatchObject({ before: false, after: true });
    const secret = await svc.set("plugins.abc123.config.token", "leak", user);
    expect(secret).toMatchObject({ status: "secret_link", changes: [], url: "/company/settings/instance/cordis-plugins?plugin=abc123" });
    const raw = await readFile(path.join(dir, "journal.json"), "utf8");
    expect(raw).not.toContain("leak");
    expect(raw).not.toContain("s3cret");
  });
});

describe("journal entries of a whole-config save", () => {
  it("records a secret as set or cleared, never its value, and not undoable", () => {
    const before = plugin({ secretsSet: [] });
    const after = plugin({ secretsSet: ["token"], config: { subject: "mailto:b@example.com", retries: 2 } });
    const sent = secretsSentIn(before, { subject: "mailto:b@example.com", retries: 2, token: "s3cret" });
    expect([...sent]).toEqual(["plugins.abc123.config.token"]);
    const changes = diffKeys(pluginKeys(before), pluginKeys(after), { ...user, secretsSent: sent });
    expect(changes.map((change) => [change.key, change.secretChange ?? null, change.undoable])).toEqual([
      ["plugins.abc123.config.subject", null, true],
      ["plugins.abc123.config.token", "set", false],
    ]);
    expect(JSON.stringify(changes)).not.toContain("s3cret");
    const replaced = diffKeys(pluginKeys(after), pluginKeys(after), { ...user, secretsSent: sent });
    expect(replaced).toEqual([expect.objectContaining({ key: "plugins.abc123.config.token", secretChange: "set" })]);
  });
});

describe("setAt", () => {
  it("writes a copy without touching the original and removes on undefined", () => {
    const original = { a: { b: 1, c: 2 } };
    expect(setAt(original, ["a", "b"], 5)).toEqual({ a: { b: 5, c: 2 } });
    expect(setAt(original, ["a", "c"], undefined)).toEqual({ a: { b: 1 } });
    expect(setAt(original, ["x", "y"], true)).toEqual({ a: { b: 1, c: 2 }, x: { y: true } });
    expect(original).toEqual({ a: { b: 1, c: 2 } });
  });

  it("refuses a segment that reaches an object prototype", () => {
    expect(() => setAt({}, ["__proto__", "polluted"], true)).toThrow(/Invalid configuration path segment/);
    expect(() => setAt({}, ["a", "constructor", "prototype"], true)).toThrow(/Invalid configuration path segment/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
