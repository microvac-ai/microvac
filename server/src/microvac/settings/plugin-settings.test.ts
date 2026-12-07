import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import z from "@deepseek-ai/schemastery";
import type { Context } from "@deepseek-ai/cordis";
import { startMicrovacServer, type MicrovacServerOptions } from "../kernel/start.js";
import type { ShutdownSignal } from "../kernel/legacy-paperclip.js";
import { activePluginSettings, PluginConfigInvalidError, PluginNotFoundError } from "./plugin-settings.js";

type FakeServer = { shutdown: (signal?: ShutdownSignal) => Promise<void> };

const GreeterConfig = z.object({
  greeting: z.string().default("hello").description("What the greeter says."),
  token: z.string().role("secret"),
  tone: z.union(["dry", "warm"]).default("dry"),
});

describe("plugin settings", () => {
  let dir: string;
  let configPath: string;
  let applied: { greeting: string; token?: string; tone: string }[];
  let options: MicrovacServerOptions<FakeServer>;
  let started: FakeServer | undefined;

  const writeConfig = (lines: string[]) => writeFileSync(configPath, [...lines, ""].join("\n"));
  const greeterEntry = (greeting: string) => [
    "- id: greeter",
    "  name: cordis:test/greeter",
    "  config:",
    `    greeting: ${greeting}`,
    "    token: s3cret",
  ];

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "microvac-settings-"));
    configPath = path.join(dir, "microvac.yml");
    applied = [];
    options = {
      configPath,
      createPluginWorkerManager: () => ({ stopAll: async () => {} }) as never,
      startLegacyServer: async () => ({ shutdown: async () => {} }),
      builtins: {
        "test/greeter": {
          name: "greeter",
          Config: GreeterConfig,
          apply(_ctx: Context, config: { greeting: string; token?: string; tone: string }) {
            applied.push({ ...config });
          },
        },
      },
    };
  });

  afterEach(async () => {
    await started?.shutdown("SIGTERM");
    started = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it("lists the microvac.yml plugins with their form and config, never a secret value", async () => {
    writeConfig([...greeterEntry("hi"), "- id: issue-defaults", '  name: "@microvac/plugin-issue-defaults"']);
    started = await startMicrovacServer(options);
    const plugins = activePluginSettings()!.list();
    expect(plugins.map((plugin) => plugin.id)).toEqual(["greeter", "issue-defaults"]);
    expect(plugins[0]).toEqual({
      id: "greeter",
      name: "cordis:test/greeter",
      displayName: "Greeter",
      description: null,
      version: null,
      source: "builtin",
      trustLevel: "internal",
      integrity: null,
      lastError: null,
      disabled: false,
      restartRequired: false,
      state: "running",
      schema: {
        type: "object",
        fields: [
          { key: "greeting", node: { type: "string", default: "hello", description: "What the greeter says." } },
          { key: "token", node: { type: "string", secret: true } },
          { key: "tone", node: { type: "choice", options: ["dry", "warm"], default: "dry" } },
        ],
      },
      config: { greeting: "hi" },
      secretsSet: ["token"],
    });
    expect(plugins[1].schema).toMatchObject({
      type: "object",
      fields: [
        { key: "policy", node: { type: "choice", options: ["unassigned", "last-used", "primary-agent"] } },
        { key: "status", node: { type: "choice", options: ["todo", "backlog"] } },
      ],
    });
    expect(JSON.stringify(plugins)).not.toContain("s3cret");
    expect(plugins[1]).toMatchObject({
      displayName: "Issue defaults",
      source: "bundled",
      trustLevel: "internal",
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      description: expect.any(String),
    });
  });

  it("describes a package installed next to microvac.yml with its version, integrity and trust level", async () => {
    const pkgDir = path.join(dir, "node_modules", "@deepseek-ai", "dsh-greeter");
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name: "@deepseek-ai/dsh-greeter", version: "1.2.3", description: "Says hi.", main: "index.cjs", keywords: ["dsh-plugin"] }),
    );
    writeFileSync(path.join(pkgDir, "index.cjs"), "exports.name = 'dsh-greeter'; exports.apply = () => {};\n");
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({ packages: { "node_modules/@deepseek-ai/dsh-greeter": { version: "1.2.3", integrity: "sha512-abc" } } }),
    );
    writeConfig(["- id: dsh-greeter", '  name: "@deepseek-ai/dsh-greeter"']);
    started = await startMicrovacServer(options);
    expect(activePluginSettings()!.list()[0]).toMatchObject({
      displayName: "Dsh greeter",
      description: "Says hi.",
      version: "1.2.3",
      source: "npm",
      trustLevel: "official-dsh",
      integrity: "sha512-abc",
    });
  });

  it("keeps the startup error of a failed plugin", async () => {
    options.builtins!["test/broken"] = {
      name: "broken",
      apply() {
        throw new Error("boom at startup");
      },
    };
    writeConfig(["- id: broken", "  name: cordis:test/broken"]);
    started = await startMicrovacServer(options);
    await vi.waitFor(() => expect(activePluginSettings()!.list()[0].state).toBe("failed"));
    expect(activePluginSettings()!.list()[0].lastError).toContain("boom at startup");
  });

  it("lists the entries in file order, an all-digit id included", async () => {
    writeConfig([
      "- id: issue-defaults",
      '  name: "@microvac/plugin-issue-defaults"',
      '- id: "34576533"',
      "  name: cordis:test/greeter",
    ]);
    started = await startMicrovacServer(options);
    expect(activePluginSettings()!.list().map((plugin) => plugin.id)).toEqual(["issue-defaults", "34576533"]);
  });

  it("adds an entry to microvac.yml and starts it", async () => {
    writeConfig(["- id: issue-defaults", '  name: "@microvac/plugin-issue-defaults"']);
    started = await startMicrovacServer(options);
    const added = await activePluginSettings()!.add("cordis:test/greeter");
    expect(added).toMatchObject({ name: "cordis:test/greeter", state: "running", config: {} });
    expect(added.id).toMatch(/^[0-9a-f]{8}$/);
    expect(applied).toEqual([{ greeting: "hello", tone: "dry" }]);
    expect(activePluginSettings()!.list().map((plugin) => plugin.id)).toEqual(["issue-defaults", added.id]);
    // An all-digit id such as 1e797171 reads as a number in YAML, so the writer quotes it.
    const file = readFileSync(configPath, "utf8");
    const entries = [`- id: ${added.id}\n  name: cordis:test/greeter`, `- id: '${added.id}'\n  name: cordis:test/greeter`];
    expect(entries.some((entry) => file.includes(entry))).toBe(true);
    expect(activePluginSettings()!.filename).toBe(configPath);
  });

  it("writes an update to microvac.yml and applies it, keeping the secret it leaves out", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    const updated = await activePluginSettings()!.update("greeter", { greeting: "bonjour", tone: "warm" });
    expect(updated.config).toEqual({ greeting: "bonjour", tone: "warm" });
    expect(updated.secretsSet).toEqual(["token"]);
    const file = readFileSync(configPath, "utf8");
    expect(file).toMatch(/greeting: bonjour/);
    expect(file).toMatch(/token: s3cret/);
    expect(applied.at(-1)).toEqual({ greeting: "bonjour", token: "s3cret", tone: "warm" });
  });

  it("rejects an invalid config without touching microvac.yml or the running plugin", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    const before = readFileSync(configPath, "utf8");
    const runs = applied.length;
    const error = await activePluginSettings()!.update("greeter", { tone: "loud" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PluginConfigInvalidError);
    expect((error as PluginConfigInvalidError).issues.join("\n")).toMatch(/tone/);
    expect(readFileSync(configPath, "utf8")).toBe(before);
    expect(applied).toHaveLength(runs);
  });

  it("disables and enables an entry, keeping its config in microvac.yml", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    const settings = activePluginSettings()!;
    const off = await settings.setDisabled("greeter", true);
    expect(off).toMatchObject({ disabled: true, state: "stopped" });
    expect(readFileSync(configPath, "utf8")).toMatch(/disabled: true/);
    const runs = applied.length;
    const on = await settings.setDisabled("greeter", false);
    expect(on).toMatchObject({ disabled: false, state: "running" });
    expect(readFileSync(configPath, "utf8")).not.toMatch(/disabled/);
    expect(readFileSync(configPath, "utf8")).toMatch(/token: s3cret/);
    expect(applied).toHaveLength(runs + 1);
  });

  it("removes an entry, config included, from microvac.yml", async () => {
    writeConfig([...greeterEntry("hi"), "- id: issue-defaults", '  name: "@microvac/plugin-issue-defaults"']);
    started = await startMicrovacServer(options);
    const settings = activePluginSettings()!;
    const removed = await settings.remove("greeter");
    expect(removed).toMatchObject({ id: "greeter", name: "cordis:test/greeter" });
    expect(settings.list().map((plugin) => plugin.id)).toEqual(["issue-defaults"]);
    const file = readFileSync(configPath, "utf8");
    expect(file).not.toMatch(/greeter|s3cret/);
    expect(file).toMatch(/issue-defaults/);
  });

  it("gives the config a plugin runs with, and flags an entry whose package changed version", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    const settings = activePluginSettings()!;
    expect(settings.runtimeConfig("greeter")).toEqual({ greeting: "hi", token: "s3cret" });
    settings.markRestartRequired("greeter");
    expect(settings.get("greeter").restartRequired).toBe(true);
    expect(() => settings.markRestartRequired("missing")).toThrow(PluginNotFoundError);
  });

  it("reports an entry microvac.yml does not have", async () => {
    started = await startMicrovacServer(options);
    await expect(activePluginSettings()!.update("missing", {})).rejects.toBeInstanceOf(PluginNotFoundError);
  });

  it("reloads a plugin when microvac.yml is edited by hand", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    expect(applied.at(-1)?.greeting).toBe("hi");
    writeConfig(greeterEntry("salut"));
    await vi.waitFor(() => expect(applied.at(-1)?.greeting).toBe("salut"), { timeout: 5000, interval: 50 });
    expect(activePluginSettings()!.list()[0].config).toEqual({ greeting: "salut" });
  });

  it("lists bundled packages microvac.yml does not list yet, and drops one once added", async () => {
    writeConfig(greeterEntry("hi"));
    started = await startMicrovacServer(options);
    const settings = activePluginSettings()!;
    const available = settings.listAvailableBundled();
    expect(available.map((plugin) => plugin.name)).toContain("@microvac/plugin-wayfinder");
    expect(available.find((plugin) => plugin.name === "@microvac/plugin-wayfinder")).toMatchObject({
      displayName: "Wayfinder",
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      description: expect.any(String),
    });
    await settings.add("@microvac/plugin-wayfinder");
    expect(settings.listAvailableBundled().map((plugin) => plugin.name)).not.toContain("@microvac/plugin-wayfinder");
    expect(settings.list().map((plugin) => plugin.name)).toContain("@microvac/plugin-wayfinder");
  });

  it("is only available while the kernel runs", async () => {
    started = await startMicrovacServer(options);
    expect(activePluginSettings()).not.toBeNull();
    await started.shutdown("SIGTERM");
    started = undefined;
    expect(activePluginSettings()).toBeNull();
  });
});
