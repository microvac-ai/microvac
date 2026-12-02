import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "./brand";
import { microvacBrandPlugin } from "./vite-brand-plugin";

type TransformHook = (code: string, id: string) => { code: string; map: null } | null;

function transformOf(plugin: ReturnType<typeof microvacBrandPlugin>): TransformHook {
  return plugin.transform as unknown as TransformHook;
}

describe("microvacBrandPlugin", () => {
  const srcDir = "/repo/ui/src";
  const transform = transformOf(microvacBrandPlugin({ srcDir }));

  it("rebrands UI source modules with the product name", () => {
    expect(PRODUCT_NAME).toBe("Microvac");
    expect(transform(`export const a = "Paperclip";`, `${srcDir}/pages/Home.tsx`)).toEqual({
      code: `export const a = "Microvac";`,
      map: null,
    });
  });

  it("ignores dependencies, tests, query modules and files outside the UI source", () => {
    const code = `export const a = "Paperclip";`;
    expect(transform(code, "/repo/node_modules/x/index.js")).toBeNull();
    expect(transform(code, `${srcDir}/node_modules/x/index.ts`)).toBeNull();
    expect(transform(code, `${srcDir}/pages/Home.test.tsx`)).toBeNull();
    expect(transform(code, `${srcDir}/pages/Home.tsx?raw`)).toBeNull();
    expect(transform(code, "/repo/packages/shared/src/a.ts")).toBeNull();
    expect(transform(code, `${srcDir}/index.css`)).toBeNull();
  });

  it("relabels the connector catalog in listed upstream modules only", () => {
    const code = `export const a = <a title="Paperclip">Plugins</a>;`;
    expect(transform(code, `${srcDir}/components/Sidebar.tsx`)?.code).toBe(
      `export const a = <a title="Microvac">Connectors</a>;`,
    );
    expect(transform(code, `${srcDir}/pages/PluginManager.tsx`)?.code).toBe(
      `export const a = <a title="Microvac">Plugins</a>;`,
    );
  });

  it("returns null when the module has nothing to rebrand", () => {
    expect(transform(`export const a = 1;`, `${srcDir}/a.ts`)).toBeNull();
  });

  it("accepts another brand", () => {
    const custom = transformOf(microvacBrandPlugin({ srcDir, brand: "Acme" }));
    expect(custom(`export const a = "Paperclip";`, `${srcDir}/a.ts`)?.code).toBe(`export const a = "Acme";`);
  });
});
