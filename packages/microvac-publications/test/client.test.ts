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

const Publications = () => null;
const Planning = () => null;
const FileText = () => null;
const Calendar = () => null;
const ui = {
  upstream: { Publications, Planning },
  icons: { FileText, Calendar },
  i18n: {
    register: (_namespace: string, messages: { en: { nav: { publications: string; planning: string } } }) => (key: string) =>
      key === "nav.publications" ? messages.en.nav.publications : key === "nav.planning" ? messages.en.nav.planning : key,
  },
  requireVersion: () => {},
};

describe("publications client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-publications build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("registers once, needing only Microvac UI 1.x from the page", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...ui, requireVersion: (wanted: string) => void (range = wanted) });
    expect(ids).toEqual(["@microvac/plugin-publications"]);
    expect(new Set(required)).toEqual(new Set(["@microvac/ui"]));
    expect(range).toBe("^1.16.0");
    expect(face.name).toBe("@microvac/plugin-publications");
    expect([...face.inject]).toEqual(["pages"]);
  });

  it("provides the Publications page and a /publications sidebar entry, with no count of its own", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    expect(provided).toHaveLength(2);
    const [slot, occupant] = provided[0]!;
    expect(slot).toBe("publications");
    expect(occupant.id).toBe("@microvac/plugin-publications");
    expect(occupant.component).toBe(Publications);
    expect(occupant.navigation?.to).toBe("/publications");
    expect(occupant.navigation?.icon).toBe(FileText);
    expect(occupant.navigation?.label()).toBe("Publications");
    expect("useCount" in occupant).toBe(false);
  });

  it("provides the Planning page and a /planning sidebar entry (MON-2118)", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    const [slot, occupant] = provided[1]!;
    expect(slot).toBe("planning");
    expect(occupant.id).toBe("@microvac/plugin-publications");
    expect(occupant.component).toBe(Planning);
    expect(occupant.navigation?.to).toBe("/planning");
    expect(occupant.navigation?.icon).toBe(Calendar);
    expect(occupant.navigation?.label()).toBe("Planning");
  });
});
