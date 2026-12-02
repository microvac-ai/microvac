import { describe, expect, it } from "vitest";
import { BLOCK_REASON_ANY, parseBlockReasonQuery } from "./block-reasons.js";

describe("parseBlockReasonQuery", () => {
  it("reads a list of reason ids, deduplicated", () => {
    expect(parseBlockReasonQuery("agent_failed, blocked_by_child,agent_failed")).toEqual(["agent_failed", "blocked_by_child"]);
    expect(parseBlockReasonQuery("acme:waiting-ci")).toEqual(["acme:waiting-ci"]);
  });

  it("accepts `*` for any registered reason", () => {
    expect(BLOCK_REASON_ANY).toBe("*");
    expect(parseBlockReasonQuery("*")).toEqual(["*"]);
  });

  it("refuses a malformed or empty value", () => {
    expect(parseBlockReasonQuery("Bad Id")).toBeNull();
    expect(parseBlockReasonQuery("**")).toBeNull();
    expect(parseBlockReasonQuery(" , ")).toBeNull();
    expect(parseBlockReasonQuery(undefined)).toBeNull();
  });
});
