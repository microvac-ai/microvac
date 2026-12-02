import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

type Source = { get(): string | undefined; subscribe?(listener: () => void): () => void };
interface ClientFace {
  name: string;
  inject: string[];
  Config?: unknown;
  apply(ctx: { bottomBar: { arrange(source: Source): () => void } }, config: { entries?: Source }): void;
}

function loadClientFace() {
  const source = readFileSync(new URL("../src/client.js", import.meta.url), "utf8");
  const rows: { id: string; factory(require: (id: string) => unknown): ClientFace }[] = [];
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
  const required: string[] = [];
  const face = rows[0]!.factory((id) => void required.push(id));
  return Object.assign(face, { ids: rows.map((row) => row.id), required });
}

describe("bottom-bar client face", () => {
  it("registers itself once, requires nothing and declares no Config of its own", () => {
    const face = loadClientFace();
    expect(face.ids).toEqual(["@microvac/plugin-bottom-bar"]);
    expect(face.required).toEqual([]);
    expect(face.inject).toEqual(["bottomBar"]);
    expect(face.Config).toBeUndefined();
  });

  it("gives the synced entries reference itself to the registry, so later changes reach the bar", () => {
    const face = loadClientFace();
    const arranged: Source[] = [];
    const entries = { get: () => "home, decisions" };
    face.apply({ bottomBar: { arrange: (source) => (arranged.push(source), () => {}) } }, { entries });
    expect(arranged).toEqual([entries]);
  });

  it("arranges no layout when the page did not receive the owner's values", () => {
    const face = loadClientFace();
    const arranged: Source[] = [];
    face.apply({ bottomBar: { arrange: (source) => (arranged.push(source), () => {}) } }, {});
    expect(arranged[0]!.get()).toBeUndefined();
  });
});
