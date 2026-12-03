// @vitest-environment node
import { describe, expect, it } from "vitest";
import { browserKernelPlugin } from "./vite-plugin";

const loader = "/repo/node_modules/.pnpm/x/node_modules/@deepseek-ai/cordis-plugin-loader/lib/index.js";

function hooks() {
  const plugin = browserKernelPlugin();
  return {
    resolveId: plugin.resolveId as (source: string, importer?: string) => string | null,
    transform: plugin.transform as (code: string, id: string) => { code: string } | null,
  };
}

describe("browserKernelPlugin", () => {
  it("gives only the Cordis loader a stand-in for Node built-ins", () => {
    const { resolveId } = hooks();
    expect(resolveId("node:url", loader)).toMatch(/node-builtins\.ts$/);
    expect(resolveId("node:module", `${loader}?v=1`)).toMatch(/node-builtins\.ts$/);
    expect(resolveId("node:url", "/repo/ui/src/main.tsx")).toBeNull();
    expect(resolveId("react", loader)).toBeNull();
  });

  it("gives only the Cordis loader a module-scoped browser process", () => {
    const { transform } = hooks();
    const code = transform("const v = process.versions.node;", loader)!.code;
    expect(code).toMatch(/^const process = /);
    expect(new Function(`${code}; return v;`)()).toBe("0");
    expect(transform("process.env.X", "/repo/ui/src/main.tsx")).toBeNull();
  });
});
