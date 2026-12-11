#!/usr/bin/env node
// Publishes every public workspace package under the `@microvac` npm scope
// (ADR 0012). Called by semantic-release (`.releaserc.json`, publishCmd) with
// the release version and branch: `rc` publishes on dist-tag `beta`, `main` on
// `latest`.
//
// Usage:
//   node scripts/microvac/publish-npm.mjs <version> <branch> [--dry-run]
//
// Steps: build the workspace, version it to <version>, then for each public
// package (dependencies first) stage its publish payload the way the upstream
// release does (`scripts/release.sh`: `prepare-bundled-package.mjs` for
// packages with bundled dependencies, `pnpm pack` otherwise), rename the staged
// manifest (`rename-packages.mjs`) and `npm publish` it (`--provenance` on
// `main` only: an rc must not depend on Sigstore being up). A version
// already on the registry is skipped, so a failed release can be re-run.
//
// Authentication comes from the environment (`NODE_AUTH_TOKEN` read by the
// `.npmrc` that actions/setup-node writes); this script never reads it.
// It rewrites tracked manifests while it runs: use it on a disposable checkout.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { publishName, rewritePublishManifest } from "./rename-packages.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const MICROVAC_REPOSITORY = "https://github.com/microvac-ai/microvac";
const DIST_TAGS = { main: "latest", rc: "beta" };
const SKILL_PACKAGE_DIRS = ["server", "packages/adapters/claude-local", "packages/adapters/codex-local"];

/** npm dist-tag a release branch publishes on. */
export function distTagForBranch(branch) {
  const tag = DIST_TAGS[branch];
  if (!tag) throw new Error(`no npm dist-tag for branch ${branch} (expected one of ${Object.keys(DIST_TAGS).join(", ")})`);
  return tag;
}

/** Renamed manifest for a staged payload: no dev dependencies, repository pinned for provenance. */
export function finalizePublishManifest(pkg) {
  const { devDependencies: _dev, ...rest } = pkg;
  const out = rewritePublishManifest(rest);
  if (out.repository === undefined) out.repository = { type: "git", url: MICROVAC_REPOSITORY };
  return out;
}

/** Only stable releases sign provenance: a Sigstore (Rekor) outage must not block an rc. */
const PROVENANCE_DIST_TAGS = new Set(["latest"]);

/** `npm` arguments publishing a staged directory. */
export function publishArgs(stageDir, distTag, { dryRun = false } = {}) {
  const args = ["publish", stageDir, "--tag", distTag, "--access", "public"];
  if (!dryRun && PROVENANCE_DIST_TAGS.has(distTag)) args.push("--provenance");
  args.push("--ignore-scripts");
  if (dryRun) args.push("--dry-run");
  return args;
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(" ")}`);
  return execFileSync(command, args, { cwd: repoRoot, stdio: "inherit", ...options });
}

function capture(command, args, options = {}) {
  return execFileSync(command, args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options });
}

function isPublished(name, version) {
  try {
    return capture("npm", ["view", `${name}@${version}`, "version"], { stdio: ["ignore", "pipe", "ignore"] }).trim() === version;
  } catch {
    return false;
  }
}

function buildWorkspace(version) {
  const env = { ...process.env, PAPERCLIP_RELEASE_REUSE_UI_DIST: "1" };
  run("pnpm", ["build"], { env });
  run("node", ["scripts/build-standalone-public-packages.mjs"], { env });
  run("bash", ["scripts/prepare-server-ui-dist.sh"], { env });
  for (const dir of SKILL_PACKAGE_DIRS) {
    rmSync(join(repoRoot, dir, "skills"), { recursive: true, force: true });
    cpSync(join(repoRoot, "skills"), join(repoRoot, dir, "skills"), { recursive: true });
  }
  run("node", ["scripts/release-package-map.mjs", "set-version", version]);
  run("bash", ["scripts/build-npm.sh", "--skip-checks", "--skip-typecheck"], { env });
  return env;
}

function listPackages() {
  return capture("node", ["scripts/release-package-map.mjs", "list"])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [dir, name, version] = line.split("\t");
      return { dir, name, version };
    });
}

function stagePackage({ dir }, stageDir, workDir, env) {
  const sourceDir = join(repoRoot, dir);
  const pkg = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
  const bundled = pkg.bundleDependencies ?? pkg.bundledDependencies ?? [];
  if (bundled.length > 0) {
    run("node", ["scripts/prepare-bundled-package.mjs", sourceDir, stageDir], { env });
    return;
  }
  const packDir = mkdtempSync(join(workDir, "pack-"));
  run("pnpm", ["pack", "--pack-destination", packDir], { cwd: sourceDir, env });
  const tarballs = readdirSync(packDir).filter((file) => file.endsWith(".tgz"));
  if (tarballs.length !== 1) throw new Error(`${dir}: expected one tarball, found ${tarballs.length}`);
  mkdirSync(stageDir, { recursive: true });
  run("tar", ["-xzf", join(packDir, tarballs[0]), "-C", stageDir, "--strip-components=1"]);
}

async function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const [version, branch] = argv.filter((arg) => arg !== "--dry-run");
  if (!version || !branch) {
    console.error("usage: publish-npm.mjs <version> <branch> [--dry-run]");
    process.exitCode = 1;
    return;
  }
  const distTag = distTagForBranch(branch);
  const env = buildWorkspace(version);
  const workDir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "microvac-publish-"));
  const packages = listPackages();
  console.log(`Publishing ${packages.length} packages at ${version} on dist-tag ${distTag}${dryRun ? " (dry run)" : ""}`);
  for (const entry of packages) {
    const target = publishName(entry.name);
    if (entry.version !== version) throw new Error(`${entry.name} is at ${entry.version}, expected ${version}`);
    if (!dryRun && isPublished(target, version)) {
      console.log(`= ${target}@${version} already on the registry, skipped`);
      continue;
    }
    const stageDir = join(workDir, target.replace("/", "__"));
    stagePackage(entry, stageDir, workDir, env);
    const manifestPath = join(stageDir, "package.json");
    const manifest = finalizePublishManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    run("npm", publishArgs(stageDir, distTag, { dryRun }));
    console.log(`+ ${target}@${version}`);
  }
  if (!dryRun) rmSync(workDir, { recursive: true, force: true });
  else console.log(`Staged payloads kept in ${workDir}`);
}

if (process.argv[1] && existsSync(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
