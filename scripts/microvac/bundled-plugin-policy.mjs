import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getReleasePackages } from "../release-package-map.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

export function readBundledPluginPolicy(rootDir = root) {
  const root = rootDir;
  const packagesDir = join(root, "packages");
  const packages = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("microvac-"))
    .map((entry) => ({ dir: `packages/${entry.name}`, ...readJson(join(packagesDir, entry.name, "package.json")) }));
  const legacyDir = join(packagesDir, "plugins");
  const misplaced = readdirSync(legacyDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => {
      const manifest = join(legacyDir, entry.name, "package.json");
      return entry.name.startsWith("microvac-") || (existsSync(manifest) && readJson(manifest).name?.startsWith("@microvac/"));
    })
    .map((entry) => `packages/plugins/${entry.name}`);
  const source = readFileSync(join(root, "server/src/microvac/kernel/bundled-plugins.ts"), "utf8");
  const match = source.match(/export const BUNDLED_PLUGINS\s*:\s*readonly string\[\]\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) throw new Error("Cannot read BUNDLED_PLUGINS");
  return {
    packages,
    published: getReleasePackages().map(({ name, dir }) => ({ name, dir })),
    dependencies: readJson(join(root, "server/package.json")).dependencies,
    bundled: JSON.parse(match[1]),
    misplaced,
  };
}

export function checkBundledPluginPolicy({ packages, published, dependencies, bundled, misplaced }) {
  const errors = misplaced.map((dir) => `${dir}: Microvac plugins must not be under packages/plugins`);
  for (const pkg of packages) {
    if (pkg.private) errors.push(`${pkg.dir}: package is private`);
    if (!published.some((entry) => entry.name === pkg.name && entry.dir === pkg.dir)) errors.push(`${pkg.dir}: package is not published by CI`);
    if (!Object.hasOwn(dependencies, pkg.name)) errors.push(`${pkg.dir}: missing from server dependencies`);
    if (!bundled.includes(pkg.name)) errors.push(`${pkg.dir}: missing from BUNDLED_PLUGINS`);
  }
  return errors;
}
