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

const HomePage = () => null;
const AllCompaniesHomePage = () => null;
const ui = {
  upstream: { HomePage, AllCompaniesHomePage },
  requireVersion: () => {},
};

describe("home-overview client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-home-overview build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("registers once, needing only Microvac UI 1.11+ from the page", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...ui, requireVersion: (wanted: string) => void (range = wanted) });
    expect(ids).toEqual(["@microvac/plugin-home-overview"]);
    expect(new Set(required)).toEqual(new Set(["@microvac/ui"]));
    expect(range).toBe("^1.11.0");
    expect(face.name).toBe("@microvac/plugin-home-overview");
    expect([...face.inject]).toEqual(["pages"]);
  });

  it("provides the macro overview home page and its All companies block, with no navigation entry", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    expect(provided).toHaveLength(2);
    const [[homeSlot, homeOccupant], [allSlot, allOccupant]] = provided as [[string, Occupant], [string, Occupant]];
    expect(homeSlot).toBe("home");
    expect(homeOccupant.id).toBe("@microvac/plugin-home-overview");
    expect(homeOccupant.component).toBe(HomePage);
    expect("navigation" in homeOccupant).toBe(false);
    expect(allSlot).toBe("home-all-companies");
    expect(allOccupant.component).toBe(AllCompaniesHomePage);
  });
});
