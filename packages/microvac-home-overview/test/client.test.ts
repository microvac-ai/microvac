import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = new URL("..", import.meta.url).pathname;
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

type Occupant = { id: string; component: unknown };
type Element = { type: unknown; props: Record<string, any> };
type Picker = (props: { context: Record<string, string> }) => Element | null;
interface ClientFace {
  name: string;
  inject: string[];
  apply(ctx: {
    pages: { provide(slot: string, occupant: Occupant): () => void };
    slots: { register(options: { name: string; id: string }, component: Picker): () => void };
    effect(start: () => () => void): void;
  }): void;
}

function load(ui: Record<string, unknown>) {
  const rows: { id: string; factory(require: (id: string) => unknown): ClientFace }[] = [];
  vm.runInNewContext(built, { window: { __ModuleLoader__: { load: (row: (typeof rows)[number]) => void rows.push(row) } } });
  const required: string[] = [];
  const face = rows[0]!.factory((id) => {
    required.push(id);
    if (id === "@microvac/ui") return ui;
    if (id === "react/jsx-runtime") return jsxRuntime;
    throw new Error(`unexpected require ${id}`);
  });
  return { face, ids: rows.map((row) => row.id), required };
}

const HomePage = () => null;
const AllCompaniesHomePage = () => null;
const ui = {
  upstream: { HomePage, AllCompaniesHomePage },
  requireVersion: () => {},
  i18n: { register: () => {}, useTranslation: () => ({ t: (key: string) => key }) },
};

/** The host page an occupant draws, and the kind of view by subject it gives to that page. */
function draws({ component }: Occupant) {
  const { type, props } = (component as () => Element)();
  return [type, typeof props.SubjectsView];
}

describe("home-overview client face", () => {
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-home-overview build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("registers once, needing only Microvac UI 1.15+ from the page", () => {
    let range: unknown;
    const { face, ids, required } = load({ ...ui, requireVersion: (wanted: string) => void (range = wanted) });
    expect(ids).toEqual(["@microvac/plugin-home-overview"]);
    expect(new Set(required)).toEqual(new Set(["@microvac/ui", "react/jsx-runtime"]));
    expect(range).toBe("^1.15.0");
    expect(face.name).toBe("@microvac/plugin-home-overview");
    expect([...face.inject]).toEqual(["pages", "slots"]);
  });

  it("provides the macro overview home page and its All companies block, with no navigation entry", () => {
    const provided: [string, Occupant][] = [];
    load(ui).face.apply({
      pages: { provide: (slot, occupant) => (provided.push([slot, occupant]), () => {}) },
      slots: { register: () => () => {} },
      effect: () => {},
    });
    expect(provided).toHaveLength(2);
    const [[homeSlot, homeOccupant], [allSlot, allOccupant]] = provided as [[string, Occupant], [string, Occupant]];
    expect(homeSlot).toBe("home");
    expect(homeOccupant.id).toBe("@microvac/plugin-home-overview");
    expect(draws(homeOccupant)).toEqual([HomePage, "function"]);
    expect("navigation" in homeOccupant).toBe(false);
    expect(allSlot).toBe("home-all-companies");
    expect(draws(allOccupant)).toEqual([AllCompaniesHomePage, "function"]);
  });
});

describe("subject of a task", () => {
  const subjects = [
    { id: "s1", title: "One", state: "active" },
    { id: "s2", title: "Two", state: "closed" },
  ];

  /** Runs the picker on the task page and returns every element it draws. */
  function draw(task: { data?: unknown; error?: unknown }, put = (_path: string, _body: unknown) => {}) {
    let Occupant!: Picker;
    const host = {
      ...ui,
      Button: "button",
      DropdownMenuItem: "item",
      api: { get: () => {}, put },
      useQueryClient: () => ({}),
      useQuery: ({ queryKey }: { queryKey: string[] }) => (queryKey.includes("task") ? { error: null, ...task } : { data: { subjects }, error: null }),
      useMutation: ({ mutationFn }: { mutationFn: (id: string | null) => void }) => ({ mutate: mutationFn, isPending: false, error: null }),
    };
    load(host).face.apply({
      pages: { provide: () => () => {} },
      slots: { register: ({ name }, component) => (expect(name).toBe("paperclip.taskDetailView"), (Occupant = component), () => {}) },
      effect: (start) => void start(),
    });
    const outer = Occupant({ context: { entityType: "issue", entityId: "t1", companyId: "c1" } })!;
    const found: Element[] = [];
    const walk = (node: any): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node?.props) return;
      found.push(node);
      walk(node.props.children);
    };
    walk((outer.type as (props: unknown) => unknown)(outer.props));
    return found;
  }

  it("offers the open subjects, and saves the choice of a person", () => {
    const puts: unknown[] = [];
    const drawn = draw({ data: { taskId: "t1", subject: subjects[0], by: "agent" } }, (path, body) => void puts.push([path, body]));
    const items = drawn.filter(({ type }) => type === "item");
    expect(items.map(({ props }) => props.children)).toEqual(["One", "subject.none"]);
    items.forEach(({ props }) => props.onSelect());
    const path = "/companies/c1/home-overview/tasks/t1/subject";
    expect(puts).toEqual([[path, { subjectId: "s1" }], [path, { subjectId: null }]]);
    expect(drawn.some(({ props }) => props.children === "subject.byAgent")).toBe(true);
  });

  it("shows nothing when the plugin is off, and says any other failure", () => {
    expect(draw({ error: { status: 404 } })).toEqual([]);
    expect(draw({ error: { status: 500 } }).map(({ props }) => props.role)).toEqual(["alert"]);
  });
});
