import { describe, expect, it } from "vitest";
import { Config, DEFAULT_ENTRIES, name } from "../src/index.js";

describe("bottom-bar host face", () => {
  it("defaults to the instance bar of the decisions spec (Decisions replaces Agents) and syncs it to the browser", () => {
    expect(name).toBe("@microvac/plugin-bottom-bar");
    expect(DEFAULT_ENTRIES).toBe("home, chat, new-task, tasks, decisions, inbox");
    expect(Config({}).entries.get()).toBe(DEFAULT_ENTRIES);
    expect(Config.dict!.entries!.meta.volatile).toBe(true);
  });

  it("keeps a configured layout", () => {
    expect(Config({ entries: "home, blocked" }).entries.get()).toBe("home, blocked");
  });
});
