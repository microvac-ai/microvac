import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";

describe("blocked host face", () => {
  it("is named after its package; Report to agent is off until an agent is set, and syncs to the browser", () => {
    expect(name).toBe("@microvac/plugin-blocked");
    expect(Config({}).reportToAgentId.get()).toBe("");
    expect(Config({ reportToAgentId: "agent-9" }).reportToAgentId.get()).toBe("agent-9");
    expect(Config.dict!.reportToAgentId!.meta.volatile).toBe(true);
  });
});
