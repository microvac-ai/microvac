import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = new URL("..", import.meta.url).pathname;
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

type Label = string | (() => string);
type Occupant = { id: string; component: unknown; useCount?: unknown; navigation?: { label: Label; to: string; icon: unknown } };
type Entry = { id: string; label: Label; to: string; slot?: string; icon: unknown };
const text = (label: Label | undefined) => (typeof label === "function" ? label() : label);
interface ClientFace {
  name: string;
  inject: string[];
  apply(
    ctx: { pages: { provide(slot: string, occupant: Occupant): () => void }; bottomBar: { provide(entry: Entry): () => void } },
    config?: unknown,
  ): void;
}

function load(modules: Record<string, unknown>) {
  const rows: { id: string; factory(require: (id: string) => unknown): ClientFace }[] = [];
  vm.runInNewContext(built, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
  const required = new Set<string>();
  const face = rows[0]!.factory((id) => {
    required.add(id);
    if (id in modules) return modules[id];
    throw new Error(`unexpected require ${id}`);
  });
  return { face, ids: rows.map((row) => row.id), required };
}

const ui = {
  requireVersion: () => {},
  StatusIcon: () => null,
  icons: { OctagonAlert: () => null },
  i18n: { register: (_namespace: string, messages: { en: { nav: { blocked: string } } }) => (key: string) => (key === "nav.blocked" ? messages.en.nav.blocked : key) },
};
const modules = { "@microvac/ui": ui, react: { createContext: () => ({}) }, "react/jsx-runtime": { jsx: () => null, jsxs: () => null, Fragment: {} } };

describe("blocked client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-blocked build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("needs Microvac UI 1.9 for the shared status icon and only the page's shared modules", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...modules, "@microvac/ui": { ...ui, requireVersion: (wanted: string) => void (range = wanted) } });
    expect(ids).toEqual(["@microvac/plugin-blocked"]);
    expect([...required].every((id) => id in modules)).toBe(true);
    expect(range).toBe("^1.9.0");
    expect([...face.inject]).toEqual(["pages", "bottomBar"]);
  });

  it("provides the Blocked page with its count, its sidebar entry, and a blocked bottom bar entry", () => {
    const provided: [string, Occupant][] = [];
    const entries: Entry[] = [];
    load(modules).face.apply(
      {
        pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) },
        bottomBar: { provide: (entry) => (entries.push(entry), () => {}) },
      },
      { reportToAgentId: { get: () => "agent-9" } },
    );
    expect(provided.map(([slot, occupant]) => [slot, occupant.id])).toEqual([["blocked", "@microvac/plugin-blocked"]]);
    expect(typeof provided[0]![1].useCount).toBe("function");
    const { label, to, icon } = provided[0]![1].navigation ?? {};
    expect({ label: text(label), to, icon }).toEqual({ label: "Blocked", to: "/blocked", icon: ui.icons.OctagonAlert });
    expect(entries.map(({ id, label, to, slot }) => ({ id, label: text(label), to, slot }))).toEqual([{ id: "blocked", label: "Blocked", to: "/blocked", slot: "blocked" }]);
  });
});
