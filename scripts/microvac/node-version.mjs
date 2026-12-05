#!/usr/bin/env node
// Fails fast when the running Node is older than the repo's engines.node.
// On the VPS the first `node` on PATH can be Hermes' own Node 22, which makes
// typechecks and tests fail with misleading errors. Called before `pnpm verify`,
// `pnpm typecheck` and `scripts/agent-preflight.mjs`.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) throw new Error(`Unreadable Node version: ${version}`);
  return match.slice(1, 4).map(Number);
}

export function requiredNodeVersion(root = repoRoot) {
  const engine = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).engines?.node ?? "";
  const match = /^>=\s*(\d+\.\d+\.\d+)$/.exec(engine.trim());
  if (!match) throw new Error(`package.json engines.node must be ">=X.Y.Z", found ${JSON.stringify(engine)}`);
  return match[1];
}

export function nodeVersionProblem(current, required) {
  const [a, b] = [parse(current), parse(required)];
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return null;
    if (a[i] < b[i]) {
      return `Node ${current.replace(/^v/, "")} is older than the required ${required} (package.json engines.node). `
        + `Put a newer Node first on PATH, e.g. PATH="$HOME/.local/bin:$PATH" on the Microvac VPS, then rerun.`;
    }
  }
  return null;
}

export function assertNodeVersion(current = process.versions.node, required = requiredNodeVersion()) {
  const problem = nodeVersionProblem(current, required);
  if (problem) throw new Error(problem);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assertNodeVersion();
  } catch (error) {
    console.error(`[node-version] ${error.message}`);
    process.exit(1);
  }
}
