import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = new URL("..", import.meta.url).pathname;
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

type Occupant = { id: string; component: unknown; navigation?: { label: () => string; icon: unknown; to: string } };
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

const Dashboard = () => null;
const LayoutDashboard = () => null;
const ui = {
  upstream: { Dashboard },
  icons: { LayoutDashboard },
  i18n: { register: (_namespace: string, messages: { en: { nav: { dashboard: string } } }) => (key: string) => (key === "nav.dashboard" ? messages.en.nav.dashboard : key) },
  requireVersion: () => {},
};

describe("dashboard-classic client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-dashboard-classic build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("registers once, needing only Microvac UI 1.x from the page", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...ui, requireVersion: (wanted: string) => void (range = wanted) });
    expect(ids).toEqual(["@microvac/plugin-dashboard-classic"]);
    expect(new Set(required)).toEqual(new Set(["@microvac/ui"]));
    expect(range).toBe("^1.10.0");
    expect(face.name).toBe("@microvac/plugin-dashboard-classic");
    expect([...face.inject]).toEqual(["pages"]);
  });

  it("provides the classic Dashboard page and a /dashboard sidebar entry, with no count of its own", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    expect(provided).toHaveLength(1);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("dashboard");
    expect(occupant.id).toBe("@microvac/plugin-dashboard-classic");
    expect(occupant.component).toBe(Dashboard);
    expect(occupant.navigation?.to).toBe("/dashboard");
    expect(occupant.navigation?.icon).toBe(LayoutDashboard);
    expect(occupant.navigation?.label()).toBe("Dashboard");
    expect("useCount" in occupant).toBe(false);
  });
});
