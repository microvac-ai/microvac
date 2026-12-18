import { describe, expect, it } from "vitest";
import { parseBootGraph } from "./boot-graph-parser";

/**
 * Mirrors `scriptJson`/the `global` case of `renderIndexInjections`
 * (`server/src/microvac/kernel/web-carrier.ts`) byte for byte: this test
 * pins the parser to that exact output shape without a cross-package import
 * between the `ui` and `server` packages.
 */
function renderGlobalRow(name: string, value: unknown): string {
  const scriptJson = (v: unknown) => (v === undefined ? "undefined" : JSON.stringify(v).replaceAll("<", "\\u003c"));
  return `<script>globalThis[${scriptJson(name)}] = ${scriptJson(value)}</script>`;
}

describe("parseBootGraph", () => {
  it("returns undefined for a shell with no kernel markup at all", () => {
    expect(parseBootGraph("<html><head></head><body></body></html>")).toBeUndefined();
  });

  it("round-trips a real boot graph rendered by renderIndexInjections", () => {
    const graph = { release: "r1", plugins: [{ id: "watch-plan", url: "/plugins/watch-plan.js", revision: "abc" }] };
    const head = renderGlobalRow("__DSH_BOOT__", graph);
    const html = `<html><head>${head}</head><body></body></html>`;
    expect(parseBootGraph(html)).toEqual(graph);
  });

  it("round-trips a value containing '<', escaped so it never breaks out of the script", () => {
    const graph = { plugins: [{ id: "a<b", label: "<script>steal()</script>" }] };
    const head = renderGlobalRow("__DSH_BOOT__", graph);
    expect(head).not.toContain("<script>steal()</script>");
    const html = `<html><head>${head}</head><body></body></html>`;
    expect(parseBootGraph(html)).toEqual(graph);
  });

  it("ignores other globals and picks __DSH_BOOT__ among several rows", () => {
    const html = `<html><head>${renderGlobalRow("__OTHER__", { nope: true })}${renderGlobalRow("__DSH_BOOT__", { yes: true })}</head><body></body></html>`;
    expect(parseBootGraph(html)).toEqual({ yes: true });
  });

  it("returns undefined for a signed-out shell whose kernel served no graph", () => {
    const head = renderGlobalRow("__DSH_BOOT__", undefined);
    const html = `<html><head>${head}</head><body></body></html>`;
    expect(parseBootGraph(html)).toBeUndefined();
  });
});
