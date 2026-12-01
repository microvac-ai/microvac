import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * Vite side of the browser kernel. `@deepseek-ai/cordis-plugin-loader` is a
 * Node package: it imports Node built-ins and reads `process` when it is
 * evaluated. In the page it only ever imports through the module system, so
 * only the loader's own module sees a browser stand-in for those, and nothing
 * else in the UI gets a global `process` or Node built-in shims.
 */
const LOADER_MODULE = /[\\/]@deepseek-ai[\\/]cordis-plugin-loader[\\/]lib[\\/]index\.js$/;
const NODE_BUILTINS = fileURLToPath(new URL("./node-builtins.ts", import.meta.url));
const BROWSER_PROCESS =
  'const process = { env: {}, versions: { node: "0" }, execArgv: [], platform: "browser", pid: 0 };\n';

export const BROWSER_KERNEL_UNBUNDLED_DEPS = ["@deepseek-ai/cordis-plugin-loader"];

export function browserKernelPlugin(): Plugin {
  return {
    name: "microvac:browser-kernel",
    enforce: "pre",
    resolveId(source, importer) {
      if (source.startsWith("node:") && importer && LOADER_MODULE.test(importer.split("?")[0]!)) return NODE_BUILTINS;
      return null;
    },
    transform(code, id) {
      if (!LOADER_MODULE.test(id.split("?")[0]!)) return null;
      return { code: BROWSER_PROCESS + code, map: null };
    },
  };
}
