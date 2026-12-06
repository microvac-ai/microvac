import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";
import { loadClientFace } from "./load-client-face.js";

describe("issue-defaults host face", () => {
  it("is named after its package, like the client face", () => {
    expect(name).toBe("@microvac/plugin-issue-defaults");
    expect(loadClientFace().name).toBe(name);
  });

  it("defaults the policy to unassigned and syncs it to the browser", () => {
    expect(Config({}).policy.get()).toBe("unassigned");
    expect(Config.dict!.policy!.meta.volatile).toBe(true);
  });

  it("accepts the policies the client face applies, and nothing else", () => {
    for (const policy of loadClientFace().POLICIES) expect(Config({ policy }).policy.get()).toBe(policy);
    expect(loadClientFace().POLICIES).toEqual(["unassigned", "last-used", "primary-agent"]);
    // What microvac.yml holds is only known at run time.
    const fromFile: unknown = JSON.parse('{ "policy": "ceo" }');
    expect(() => Config(fromFile as Parameters<typeof Config>[0])).toThrow(/policy/);
  });

  it("defaults the status to todo and syncs it to the browser", () => {
    expect(Config({}).status.get()).toBe("todo");
    expect(Config.dict!.status!.meta.volatile).toBe(true);
  });

  it("accepts the statuses the client face applies, and nothing else", () => {
    for (const status of loadClientFace().STATUSES) expect(Config({ status }).status.get()).toBe(status);
    expect(loadClientFace().STATUSES).toEqual(["todo", "backlog"]);
    const fromFile: unknown = JSON.parse('{ "status": "in_progress" }');
    expect(() => Config(fromFile as Parameters<typeof Config>[0])).toThrow(/status/);
  });
});
