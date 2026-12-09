import { describe, expect, it, vi } from "vitest";
import { createUsageReader, usedPercent } from "../src/quotas.js";

const anthropic = JSON.stringify({
  provider: "anthropic",
  windows: [
    { label: "Current session", used_percent: 15 },
    { label: "Current week", used_percent: 41 },
  ],
});

describe("usedPercent", () => {
  it("is the fullest window of a provider usage document", () => {
    expect(usedPercent(anthropic)).toBe(41);
  });

  it("is undefined for anything it cannot read", () => {
    expect(usedPercent("not json")).toBeUndefined();
    expect(usedPercent(JSON.stringify({ windows: [] }))).toBeUndefined();
    expect(usedPercent(JSON.stringify({ windows: [{ used_percent: "high" }] }))).toBeUndefined();
    expect(usedPercent(JSON.stringify({ unavailable_reason: "no credential", windows: null }))).toBeUndefined();
  });
});

describe("createUsageReader", () => {
  it("runs the configured command per provider, without a shell, and caches the answers", async () => {
    let now = 0;
    const run = vi.fn(async (_file: string, args: string[]) => (args.includes("anthropic") ? anthropic : JSON.stringify({ windows: [{ used_percent: 0 }] })));
    const read = createUsageReader({ command: ["hermes", "usage", "--provider", "{provider}", "--json"], ttlMs: 1000, run, now: () => now });
    expect(await read(["anthropic", "openai-codex", "anthropic"])).toEqual({ anthropic: 41, "openai-codex": 0 });
    expect(run).toHaveBeenCalledWith("hermes", ["usage", "--provider", "anthropic", "--json"]);
    expect(run).toHaveBeenCalledTimes(2);
    await read(["anthropic"]);
    expect(run).toHaveBeenCalledTimes(2);
    now = 2000;
    await read(["anthropic"]);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("leaves a provider out when its command fails: unknown quota", async () => {
    const run = vi.fn(async () => {
      throw new Error("exit 1");
    });
    const read = createUsageReader({ command: ["hermes", "usage", "--provider", "{provider}", "--json"], run });
    expect(await read(["anthropic"])).toEqual({});
  });

  it("reads nothing without a command", async () => {
    const run = vi.fn();
    expect(await createUsageReader({ command: [], run })(["anthropic"])).toEqual({});
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects provider names that are not plain identifiers", async () => {
    const run = vi.fn(async () => anthropic);
    const read = createUsageReader({ command: ["hermes", "usage", "--provider", "{provider}"], run });
    expect(await read(["anthropic; rm -rf /", "--help"])).toEqual({});
    expect(run).not.toHaveBeenCalled();
  });
});
