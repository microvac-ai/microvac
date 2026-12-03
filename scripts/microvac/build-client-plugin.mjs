#!/usr/bin/env node
/**
 * Builds the client face of a Microvac plugin (ADR 0009, ADR 0010).
 *
 * The plugin is written in TypeScript or JavaScript (JSX allowed) and bundled
 * with esbuild into the page module loader's format: one
 * `window.__ModuleLoader__.load({ id, factory })` call whose factory receives
 * the page's `require`. The page provides React, ReactDOM, Cordis and
 * Microvac UI (`ui/src/microvac/kernel/static-modules.ts`); they are never
 * bundled, so a plugin shares the page's single instance of each.
 *
 * The package declares what it needs in `package.json`:
 *
 *     "microvac": { "ui": "^1.0.0" }          // Microvac UI range; checked when the bundle runs
 *     "dsh": { "client": { "external": ["@microvac/ui"], ... } }
 *
 * `"dsh": { "client": { "minify": true } }` minifies the bundle (for plugins
 * that bundle large libraries).
 *
 * Usage: node scripts/microvac/build-client-plugin.mjs [packageDir]
 * Reads `src/client.{tsx,ts,jsx,js}`, writes `lib/client.js`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/** Modules the page hands every client plugin bundle (same ids as `platformModules()` in the UI). */
export const PLATFORM_MODULES = Object.freeze([
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "@deepseek-ai/cordis",
  "@microvac/ui",
]);

const ENTRY_CANDIDATES = ["src/client.tsx", "src/client.ts", "src/client.jsx", "src/client.js"];

function readManifest(packageDir) {
  return JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"));
}

/** The entry file of a package's client face. */
export function clientEntryOf(packageDir) {
  const found = ENTRY_CANDIDATES.map((file) => path.join(packageDir, file)).find((file) => existsSync(file));
  if (!found) throw new Error(`build-client-plugin: ${packageDir} has none of ${ENTRY_CANDIDATES.join(", ")}`);
  return found;
}

/**
 * Wraps esbuild's CommonJS output into the page module loader's format. The
 * Microvac UI range, when declared, is checked before the plugin's code runs:
 * a host that cannot satisfy it refuses the plugin with a named error.
 */
export function wrapForModuleLoader(id, code, uiRange) {
  const guard = uiRange
    ? `require("@microvac/ui").requireVersion(${JSON.stringify(uiRange)}, ${JSON.stringify(id)});\n`
    : "";
  return (
    `window.__ModuleLoader__.load({\n` +
    `  id: ${JSON.stringify(id)},\n` +
    `  factory: (require) => {\n` +
    `    ${guard}const module = { exports: {} };\n` +
    `    const exports = module.exports;\n` +
    `${code}\n` +
    `    return module.exports;\n` +
    `  },\n` +
    `});\n`
  );
}

/**
 * Builds a package's client face.
 * @param {{ packageDir: string, entry?: string, outfile?: string, write?: boolean, minify?: boolean }} options
 * @returns {Promise<{ id: string, code: string, outfile: string }>}
 */
export async function buildClientPlugin(options) {
  const packageDir = path.resolve(options.packageDir);
  const manifest = readManifest(packageDir);
  const id = manifest.name;
  if (typeof id !== "string" || id.length === 0) throw new Error(`build-client-plugin: ${packageDir}/package.json has no name`);
  const uiRange = manifest.microvac?.ui;
  if (uiRange !== undefined && typeof uiRange !== "string") {
    throw new Error(`build-client-plugin: ${id} microvac.ui must be a version range string`);
  }
  const external = [...PLATFORM_MODULES, ...(manifest.dsh?.client?.external ?? [])];
  const entry = options.entry ? path.resolve(packageDir, options.entry) : clientEntryOf(packageDir);
  const outfile = path.resolve(packageDir, options.outfile ?? "lib/client.js");
  const result = await build({
    entryPoints: [entry],
    absWorkingDir: packageDir,
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    external,
    minify: options.minify ?? manifest.dsh?.client?.minify === true,
    legalComments: "none",
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  const code = wrapForModuleLoader(id, result.outputFiles[0].text, uiRange);
  if (options.write !== false) {
    mkdirSync(path.dirname(outfile), { recursive: true });
    writeFileSync(outfile, code);
  }
  return { id, code, outfile };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const packageDir = process.argv[2] ?? process.cwd();
  buildClientPlugin({ packageDir }).then(
    ({ id, outfile }) => console.log(`built ${id} → ${path.relative(process.cwd(), outfile) || outfile}`),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
