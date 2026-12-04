// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterAll, describe, expect, it } from "vitest";
import { buildClientPlugin, PLATFORM_MODULES, wrapForModuleLoader } from "../../../../scripts/microvac/build-client-plugin.mjs";

const scratch = mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "build-client-plugin-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fixture(name: string, manifest: object, files: Record<string, string>) {
  const dir = path.join(scratch, name);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: `@test/${name}`, ...manifest }));
  return dir;
}

/** Runs a bundle the way the page does, with `modules` as the page's module table. */
type Row = { id: string; factory: (require: (id: string) => unknown) => Record<string, any> };

function run(code: string, modules: Record<string, unknown>) {
  const rows: Row[] = [];
  vm.runInNewContext(code, { window: { __ModuleLoader__: { load: (row: Row) => rows.push(row) } } });
  expect(rows).toHaveLength(1);
  const required: string[] = [];
  const exports = rows[0]!.factory((id) => {
    required.push(id);
    if (!(id in modules)) throw new Error(`no module ${id}`);
    return modules[id];
  });
  return { id: rows[0]!.id, exports, required };
}

describe("build-client-plugin", () => {
  it("bundles a TSX client face and leaves the platform modules to the page", async () => {
    const dir = fixture("page", {}, {
      "src/client.tsx": [
        'import { useState } from "react";',
        'import { Button } from "@microvac/ui";',
        'import { label } from "./label";',
        'export const name = "@test/page";',
        'export const inject = ["pages"];',
        "export function Page() { const [n] = useState(1); return <Button>{label(n)}</Button>; }",
        "export function apply(ctx: { pages: { provide(slot: string, o: unknown): void } }) { ctx.pages.provide(\"decisions\", { component: Page }); }",
      ].join("\n"),
      "src/label.ts": "export const label = (n: number): string => `count ${n}`;",
    });
    const { id, code, outfile } = await buildClientPlugin({ packageDir: dir });
    expect(id).toBe("@test/page");
    expect(readFileSync(outfile, "utf8")).toBe(code);
    expect(path.relative(dir, outfile)).toBe(path.join("lib", "client.js"));
    const jsx = (type: unknown, props: unknown) => ({ type, props });
    const { exports, required } = run(code, {
      react: { useState: (v: unknown) => [v] },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@microvac/ui": { Button: "Button" },
    });
    expect(exports.name).toBe("@test/page");
    expect([...exports.inject]).toEqual(["pages"]);
    expect(JSON.parse(JSON.stringify(exports.Page()))).toEqual({ type: "Button", props: { children: "count 1" } });
    expect(required).toEqual(expect.arrayContaining(["react", "@microvac/ui"]));
    // The local module is bundled, never required from the page.
    expect(required.some((request) => request.includes("label"))).toBe(false);
  });

  it("refuses to run on a host whose Microvac UI does not satisfy the declared range", async () => {
    const dir = fixture("ranged", { microvac: { ui: "^2.0.0" } }, { "src/client.ts": "export const name = 'ranged';" });
    const { code } = await buildClientPlugin({ packageDir: dir, write: false });
    const ui = {
      requireVersion(range: string, plugin: string) {
        throw new Error(`${plugin} needs Microvac UI ${range}`);
      },
    };
    expect(() => run(code, { "@microvac/ui": ui })).toThrow(/@test\/ranged needs Microvac UI \^2\.0\.0/);
  });

  it("keeps the package's declared externals out of the bundle", async () => {
    const dir = fixture("external", { dsh: { client: { platform: "web", external: ["@test/other"] } } }, {
      "src/client.js": 'import { x } from "@test/other"; export const value = x;',
    });
    const { code } = await buildClientPlugin({ packageDir: dir, write: false });
    expect(run(code, { "@test/other": { x: 42 } }).exports.value).toBe(42);
  });

  it("fails with the expected entries named when the package has no client source", async () => {
    const dir = fixture("empty", {}, { "src/index.js": "" });
    await expect(buildClientPlugin({ packageDir: dir, write: false })).rejects.toThrow(/src\/client\.tsx/);
  });

  it("lists the same platform modules as the page's static module table", () => {
    const source = readFileSync(new URL("./static-modules.ts", import.meta.url), "utf8");
    const ids = [...source.matchAll(/platform\("([^"]+)"/g)].map((match) => match[1]);
    expect([...ids].sort()).toEqual([...PLATFORM_MODULES].sort());
  });

  it("wraps CommonJS output so the factory returns module.exports", () => {
    const code = wrapForModuleLoader("x", "module.exports = { a: 1 };");
    expect(JSON.stringify(run(code, {}).exports)).toBe('{"a":1}');
  });
});

// The published packages ship the committed `lib/client.js`: a source fix
// without a rebuild never reaches the browser (task-routing, rc.31).
describe("committed client bundles", () => {
  const packagesDir = fileURLToPath(new URL("../../../../packages/", import.meta.url));
  const bundled: string[] = readdirSync(packagesDir).filter(
    (name: string) => existsSync(path.join(packagesDir, name, "lib/client.js")) && existsSync(path.join(packagesDir, name, "package.json")),
  );

  it.each(bundled)("packages/%s/lib/client.js matches its source", async (name: string) => {
    const packageDir = path.join(packagesDir, name);
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(code, "run `node scripts/microvac/build-client-plugin.mjs <package>` and commit lib/client.js").toBe(
      readFileSync(path.join(packageDir, "lib/client.js"), "utf8"),
    );
  });
});
