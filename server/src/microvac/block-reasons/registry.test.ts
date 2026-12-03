import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import {
  BlockReasonRegistry,
  blockReasonIssueIds,
  computeBlockReasons,
  redactBlockReasons,
  withBlockReasons,
  type BlockReasonDefinition,
  type BlockReasonSubject,
} from "./registry.js";

const request = { db: {} as never, companyId: "company" };
const subject = (id: string, status = "todo", parentId: string | null = null): BlockReasonSubject => ({ id, status, parentId });

function reason(id: string, priority: number, issueIds: string[]): BlockReasonDefinition {
  return {
    id,
    label: id,
    priority,
    detect: async (issues) => new Map(issues.filter((issue) => issueIds.includes(issue.id)).map((issue) => [issue.id, null])),
    candidates: async () => issueIds,
  };
}

describe("BlockReasonRegistry", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
  });

  async function start(...definitions: BlockReasonDefinition[]) {
    const root = new Context();
    fibers.push(await root.plugin(BlockReasonRegistry));
    const fiber = await root.plugin({
      name: "test/reasons",
      inject: ["blockReasons"],
      apply(ctx: Context) {
        for (const definition of definitions) ctx.blockReasons.register(definition);
      },
    });
    fibers.push(fiber);
    return { root, fiber };
  }

  it("returns no reason without a running kernel", async () => {
    expect(computeBlockReasons(request, [subject("a")])).toBeNull();
    expect(await withBlockReasons(request, [subject("a")])).toEqual([subject("a")]);
    expect(await blockReasonIssueIds(request, ["x"], undefined)).toEqual([]);
  });

  it("orders reasons by priority and skips closed issues", async () => {
    await start(reason("late", 20, ["a", "b", "done"]), reason("early", 10, ["a", "done"]));
    const reasons = await computeBlockReasons(request, [subject("a"), subject("b"), subject("c"), subject("done", "done")])!;
    expect(reasons.get("a")?.map((entry) => entry.id)).toEqual(["early", "late"]);
    expect(reasons.get("b")?.map((entry) => entry.id)).toEqual(["late"]);
    expect(reasons.has("c")).toBe(false);
    expect(reasons.has("done")).toBe(false);
    const rows = await withBlockReasons(request, [subject("a"), subject("c")]);
    expect(rows.map((row) => row.blockReason?.id ?? null)).toEqual(["early", null]);
  });

  it("filters by the union of the asked reasons, within the ids already asked", async () => {
    await start(reason("one", 1, ["a", "b"]), reason("two", 2, ["c"]));
    expect((await blockReasonIssueIds(request, ["one", "two", "unknown"], undefined)).sort()).toEqual(["a", "b", "c"]);
    expect(await blockReasonIssueIds(request, ["one"], ["b", "z"])).toEqual(["b"]);
  });

  it("matches every registered reason, a plugin's included, for `*`", async () => {
    await start(reason("one", 1, ["a"]), reason("acme:waiting-ci", 2, ["b", "c"]));
    expect((await blockReasonIssueIds(request, ["*"], undefined)).sort()).toEqual(["a", "b", "c"]);
    expect(await blockReasonIssueIds(request, ["*"], ["c", "z"])).toEqual(["c"]);
  });

  it("removes a plugin's reasons when the plugin stops, and refuses a duplicate id", async () => {
    const { root, fiber } = await start(reason("one", 1, ["a"]));
    await expect(
      root.plugin({ name: "test/dup", inject: ["blockReasons"], apply: (ctx: Context) => void ctx.blockReasons.register(reason("one", 5, [])) })
        .then((dup) => dup.await?.()),
    ).rejects.toThrow(/already registered/);
    await fiber.dispose();
    expect((await computeBlockReasons(request, [subject("a")]))?.size).toBe(0);
  });

  it("hides the issue a detail points at from a reader who cannot see it", async () => {
    const pointed = { id: "blocked_by_child", label: "x", priority: 3, detail: { issueId: "secret", title: "Secret", reasonId: "agent_failed" } };
    const own = { id: "agent_failed", label: "y", priority: 2, detail: { text: "boom" } };
    const redacted = await redactBlockReasons([pointed, own, null], async () => new Set());
    expect(redacted).toEqual([{ ...pointed, detail: { reasonId: "agent_failed" } }, own, null]);
    expect(await redactBlockReasons([pointed], async (ids) => new Set(ids))).toEqual([pointed]);
  });
});
