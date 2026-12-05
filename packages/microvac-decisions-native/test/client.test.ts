import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = new URL("..", import.meta.url).pathname;
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

type Occupant = { id: string; component: unknown; useCount?: unknown };
interface ClientFace {
  name: string;
  inject: string[];
  apply(ctx: { pages: { provide(slot: string, occupant: Occupant): () => void } }): void;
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
  upstream: { InteractionCard: () => null },
  cards: { PluginCard: () => null },
  i18n: { register: () => (key: string) => key, useTranslation: () => ({ t: (key: string) => key, language: "en" }) },
};
const modules = { "@microvac/ui": ui, react: {}, "react/jsx-runtime": { jsx: () => null, jsxs: () => null, Fragment: {} } };

describe("decisions-native client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-decisions-native build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("needs Microvac UI 1.3 and only the page's shared modules", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...modules, "@microvac/ui": { ...ui, requireVersion: (wanted: string) => void (range = wanted) } });
    expect(ids).toEqual(["@microvac/plugin-decisions-native"]);
    expect([...required].every((id) => id in modules)).toBe(true);
    expect(range).toBe("^1.5.0");
    expect([...face.inject]).toEqual(["pages"]);
  });

  it("provides the Decisions page with its count, and the answer-first interaction card", () => {
    const provided: [string, Occupant][] = [];
    load(modules).face.apply({ pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) } });
    expect(provided.map(([slot, occupant]) => [slot, occupant.id])).toEqual([
      ["decisions", "@microvac/plugin-decisions-native"],
      ["interaction-card", "@microvac/plugin-decisions-native"],
    ]);
    expect(typeof provided[0]![1].useCount).toBe("function");
    expect(provided[1]![1].useCount).toBeUndefined();
  });
});
