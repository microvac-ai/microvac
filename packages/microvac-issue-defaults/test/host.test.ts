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
});
