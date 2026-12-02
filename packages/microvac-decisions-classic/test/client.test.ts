import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = new URL("..", import.meta.url).pathname;
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

type Occupant = { id: string; component: unknown };
interface ClientFace {
  name: string;
  inject: string[];
  apply(ctx: { pages: { provide(slot: string, occupant: Occupant): () => void } }): void;
}

function load(ui: Record<string, unknown>) {
  const rows: { id: string; factory(require: (id: string) => unknown): ClientFace }[] = [];
  vm.runInNewContext(built, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
  const required: string[] = [];
  const face = rows[0]!.factory((id) => {
    required.push(id);
    if (id === "@microvac/ui") return ui;
    throw new Error(`unexpected require ${id}`);
  });
  return { face, ids: rows.map((row) => row.id), required };
}

const DecisionsPage = () => null;
const InteractionCard = () => null;
const ui = { upstream: { DecisionsPage, InteractionCard }, requireVersion: () => {} };

describe("decisions-classic client face", () => {
  it("is the build of src/client.ts (run `pnpm --filter @microvac/plugin-decisions-classic build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("registers once, needing only Microvac UI 1.x from the page", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...ui, requireVersion: (wanted: string) => void (range = wanted) });
    expect(ids).toEqual(["@microvac/plugin-decisions-classic"]);
    expect(new Set(required)).toEqual(new Set(["@microvac/ui"]));
    expect(range).toBe("^1.0.0");
    expect(face.name).toBe("@microvac/plugin-decisions-classic");
    expect([...face.inject]).toEqual(["pages"]);
  });

  it("provides the upstream Decisions page and interaction card untouched, with no count of its own", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    expect(provided.map(([slot, occupant]) => [slot, occupant.component])).toEqual([
      ["decisions", DecisionsPage],
      ["interaction-card", InteractionCard],
    ]);
    expect(provided.every(([, occupant]) => !("useCount" in occupant))).toBe(true);
  });
});
