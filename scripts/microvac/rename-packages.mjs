#!/usr/bin/env node
// Publish-time rename: Microvac source keeps the upstream `@paperclipai/*`
// names so upstream merges stay conflict-free; only the published manifests
// move to the `@microvac` scope. Compiled code keeps `import "@paperclipai/x"`,
// which resolves through an npm alias dependency to the Microvac package.
//
// Usage:
//   node scripts/microvac/rename-packages.mjs <publish-dir>...   rewrite <dir>/package.json
//   node scripts/microvac/rename-packages.mjs --dry-run          list old -> new names
//
// Run it on a directory already prepared for publishing (workspace ranges
// resolved, e.g. by scripts/prepare-bundled-package.mjs), right before
// `npm pack` / `npm publish`.

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UPSTREAM_SCOPE = "@paperclipai/";
const UPSTREAM_CLI = "paperclipai";
const MICROVAC_SCOPE = "@microvac/";
const MICROVAC_CLI = `${MICROVAC_SCOPE}cli`;
const MICROVAC_BIN = "microvac";
const MICROVAC_REPOSITORY = "https://github.com/microvac-ai/microvac";
const DEPENDENCY_SECTIONS = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];

/**
 * Published name for a workspace package: upstream names move to the Microvac
 * scope, Microvac's own packages keep theirs, anything else is null.
 */
export function publishName(name) {
  if (name === UPSTREAM_CLI) return MICROVAC_CLI;
  if (typeof name !== "string") return null;
  if (name.startsWith(UPSTREAM_SCOPE)) return MICROVAC_SCOPE + name.slice(UPSTREAM_SCOPE.length);
  if (name.startsWith(MICROVAC_SCOPE)) return name;
  return null;
}

function rewriteDependencies(section, deps) {
  return Object.fromEntries(
    Object.entries(deps).map(([name, spec]) => {
      const target = publishName(name);
      if (!target || target === name) return [name, spec];
      if (typeof spec !== "string") return [name, spec];
      if (spec.startsWith("workspace:")) {
        throw new Error(`${section}: ${spec} for ${name} must be resolved before renaming (prepare the publish manifest first)`);
      }
      if (spec.startsWith("npm:") || spec.includes(":")) return [name, spec];
      return [name, `npm:${target}@${spec}`];
    }),
  );
}

function rewriteBin(originalName, bin) {
  if (originalName !== UPSTREAM_CLI || bin === undefined) return bin;
  const target = typeof bin === "string" ? bin : bin[UPSTREAM_CLI];
  if (!target) return bin;
  const rest = typeof bin === "string" ? {} : bin;
  return { [MICROVAC_BIN]: target, ...rest, [UPSTREAM_CLI]: target };
}

/** Returns a copy of a publish-ready upstream manifest renamed for Microvac. */
export function rewritePublishManifest(pkg) {
  const name = publishName(pkg.name);
  if (!name) throw new Error(`${pkg.name} is not a publishable package (expected ${UPSTREAM_SCOPE}*, ${MICROVAC_SCOPE}* or ${UPSTREAM_CLI})`);
  const out = structuredClone(pkg);
  out.name = name;
  for (const section of DEPENDENCY_SECTIONS) {
    if (out[section]) out[section] = rewriteDependencies(section, out[section]);
  }
  const bin = rewriteBin(pkg.name, out.bin);
  if (bin !== undefined) out.bin = bin;
  if (out.repository !== undefined) {
    out.repository = typeof out.repository === "string"
      ? MICROVAC_REPOSITORY
      : { ...out.repository, url: MICROVAC_REPOSITORY };
  }
  if (out.homepage !== undefined) out.homepage = MICROVAC_REPOSITORY;
  if (out.bugs !== undefined) out.bugs = { url: `${MICROVAC_REPOSITORY}/issues` };
  return out;
}

/** Rewrites `<dir>/package.json` in place and reports the rename. */
export function renamePackageDir(dir) {
  const manifestPath = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
  const out = rewritePublishManifest(pkg);
  writeFileSync(manifestPath, `${JSON.stringify(out, null, 2)}\n`);
  return { from: pkg.name, to: out.name };
}

async function dryRun() {
  const { discoverPublicPackages } = await import("../release-package-map.mjs");
  for (const { dir, name } of discoverPublicPackages()) {
    console.log(`${dir}\t${name} -> ${publishName(name) ?? "(not published)"}`);
  }
}

async function main(args) {
  if (args.includes("--dry-run")) return dryRun();
  if (args.length === 0) {
    console.error("usage: rename-packages.mjs <publish-dir>... | --dry-run");
    process.exitCode = 1;
    return;
  }
  for (const dir of args) {
    const { from, to } = renamePackageDir(resolve(dir));
    console.log(`${from} -> ${to}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
