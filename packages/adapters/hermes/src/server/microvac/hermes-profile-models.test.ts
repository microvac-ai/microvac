import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listHermesModels,
  parseHermesProfileModels,
  profileModelChoices,
  readHermesProfileModels,
  readSessionModel,
  resolveAlias,
} from "./hermes-profile-models.js";

// Shape of a real profile config.yaml (company-os profiles, 2026-12).
const PROFILE = `model:
  default: claude-opus-5-5
  provider: anthropic
fallback_providers:
  - provider: openai-codex
    model: gpt-6.1-terra
  - provider: openrouter
    model: deepseek/deepseek-v4.1-flash
model_aliases:
  gpt61-terra:
    model: gpt-6.1-terra
    provider: openai-codex
  claude-sonnet-5:
    model: claude-sonnet-5
    provider: anthropic
`;

function writeStateDb(home: string, rows: Array<{ id: string; model: string; provider: string; runtime?: object }>): void {
  const db = new DatabaseSync(path.join(home, "state.db"));
  db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, billing_provider TEXT, model_config TEXT)");
  const insert = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?)");
  for (const row of rows) {
    insert.run(row.id, row.model, row.provider, row.runtime ? JSON.stringify({ gateway_runtime: row.runtime }) : null);
  }
  db.close();
}

describe("parseHermesProfileModels", () => {
  it("reads the default, the fallback chain and the aliases", () => {
    const profile = parseHermesProfileModels(PROFILE);
    expect(profile.defaultModel).toEqual({ model: "claude-opus-5-5", provider: "anthropic" });
    expect(profile.fallbacks).toEqual([
      { model: "gpt-6.1-terra", provider: "openai-codex" },
      { model: "deepseek/deepseek-v4.1-flash", provider: "openrouter" },
    ]);
    expect(resolveAlias(profile, { model: "GPT61-terra", provider: null })).toEqual({ model: "gpt-6.1-terra", provider: "openai-codex" });
    expect(resolveAlias(profile, { model: "other", provider: null })).toEqual({ model: "other", provider: null });
  });

  it("lists every configured model once", () => {
    expect(profileModelChoices(parseHermesProfileModels(PROFILE))).toEqual([
      { model: "claude-opus-5-5", provider: "anthropic" },
      { model: "gpt-6.1-terra", provider: "openai-codex" },
      { model: "deepseek/deepseek-v4.1-flash", provider: "openrouter" },
      { model: "claude-sonnet-5", provider: "anthropic" },
    ]);
  });

  it("accepts a bare model string and the legacy single fallback_model", () => {
    const profile = parseHermesProfileModels("model: gpt-6-sol\nfallback_model:\n  provider: anthropic\n  model: claude-sonnet-5\n");
    expect(profile.defaultModel).toEqual({ model: "gpt-6-sol", provider: null });
    expect(profile.fallbacks).toEqual([{ model: "claude-sonnet-5", provider: "anthropic" }]);
  });

  it("returns an empty profile for an empty file and throws on malformed YAML", () => {
    expect(parseHermesProfileModels("")).toMatchObject({ defaultModel: null, fallbacks: [] });
    expect(() => parseHermesProfileModels("model: [unclosed")).toThrow();
  });
});

describe("profile files", () => {
  let home: string;
  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-home-"));
  });
  afterEach(async () => {
    await fs.rm(home, { recursive: true, force: true });
  });

  it("lists the models of the root config and every profile, skipping unreadable ones", async () => {
    await fs.writeFile(path.join(home, "config.yaml"), PROFILE, "utf8");
    for (const [name, content] of [["a", "model:\n  default: gpt-6.1-terra\n  provider: copilot\n"], ["b", "model: [broken"], ["c", ""]]) {
      await fs.mkdir(path.join(home, "profiles", name), { recursive: true });
      await fs.writeFile(path.join(home, "profiles", name, "config.yaml"), content, "utf8");
    }
    await expect(listHermesModels(home)).resolves.toEqual([
      { id: "claude-opus-5-5", label: "claude-opus-5-5 (anthropic)" },
      { id: "gpt-6.1-terra", label: "gpt-6.1-terra (copilot, openai-codex)" },
      { id: "deepseek/deepseek-v4.1-flash", label: "deepseek/deepseek-v4.1-flash (openrouter)" },
      { id: "claude-sonnet-5", label: "claude-sonnet-5 (anthropic)" },
    ]);
  });

  it("lists nothing for a missing install", async () => {
    await expect(listHermesModels(path.join(home, "absent"))).resolves.toEqual([]);
  });

  it("treats a profile without config.yaml as empty", async () => {
    await expect(readHermesProfileModels(home)).resolves.toMatchObject({ defaultModel: null, fallbacks: [] });
  });

  it("reads the model a session really ran on, fallback included", () => {
    writeStateDb(home, [
      { id: "s-plain", model: "claude-opus-5-5", provider: "anthropic" },
      { id: "s-fallback", model: "claude-nonexistent-9", provider: "anthropic",
        runtime: { provider: "openai-codex", model: "gpt-6.1-terra", fallback_active: true } },
    ]);
    expect(readSessionModel(home, "s-plain")).toEqual({ model: "claude-opus-5-5", provider: "anthropic", fallbackActive: false });
    expect(readSessionModel(home, "s-fallback")).toEqual({ model: "gpt-6.1-terra", provider: "openai-codex", fallbackActive: true });
    expect(readSessionModel(home, "missing")).toBeNull();
  });

  it("throws when the profile has no state.db, without creating one", () => {
    expect(() => readSessionModel(home, "s")).toThrow();
    return expect(fs.access(path.join(home, "state.db"))).rejects.toThrow();
  });
});
