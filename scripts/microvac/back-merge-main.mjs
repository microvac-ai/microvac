#!/usr/bin/env node
// Merges main back into rc after a stable release (quality-release, job back-merge).
// Without it the stable tags (microvac-vX.Y.Z) are unreachable from rc: semantic-release
// keeps cutting X.Y.Z-rc.N below the stable, and the Beta channel is offered the stable
// instead of the latest rc. Always a merge commit (never a squash), pushed straight to rc.
// Both branches prepend to CHANGELOG.md, so it conflicts on every stable release: it is
// resolved here. Any other conflict aborts without pushing and is reported (exit 2).
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HEADING = /^#{1,2} \[[^\]]+\]/;

function sections(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (HEADING.test(line) || out.length === 0) out.push({ heading: line.match(HEADING)?.[0] ?? "", lines: [] });
    out[out.length - 1].lines.push(line);
  }
  return out;
}

/** rc's changelog with the release sections only main has prepended, in main's order. */
export function mergeChangelogs(rc, main) {
  const known = new Set(sections(rc).map((s) => s.heading));
  const added = sections(main).filter((s) => s.heading && !known.has(s.heading));
  return added.map((s) => s.lines.join("\n").replace(/\n*$/, "\n\n")).join("") + rc;
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function tryGit(cwd, ...args) {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
}

function attempt(cwd, remote) {
  git(cwd, "fetch", "-q", "--tags", remote, "main", "rc");
  git(cwd, "checkout", "-q", "-B", "rc", `${remote}/rc`);
  if (tryGit(cwd, "merge-base", "--is-ancestor", `${remote}/main`, "HEAD")) return { status: "up-to-date" };
  const message = "chore: merge main back into rc after the stable release";
  if (!tryGit(cwd, "merge", "--no-ff", "--no-edit", "-m", message, `${remote}/main`)) {
    const files = git(cwd, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
    const others = files.filter((f) => f !== "CHANGELOG.md");
    if (others.length) {
      git(cwd, "merge", "--abort");
      return { status: "conflict", files: others };
    }
    const show = (ref) => execFileSync("git", ["show", `${ref}:CHANGELOG.md`], { cwd, encoding: "utf8" });
    writeFileSync(join(cwd, "CHANGELOG.md"), mergeChangelogs(show(`${remote}/rc`), show(`${remote}/main`)));
    git(cwd, "add", "CHANGELOG.md");
    git(cwd, "commit", "-q", "--no-edit");
  }
  if (!tryGit(cwd, "push", "-q", remote, "HEAD:refs/heads/rc")) return { status: "rejected" };
  return { status: "merged", commit: git(cwd, "rev-parse", "HEAD") };
}

/** Merges <remote>/main into <remote>/rc; retries when rc moves during the push. */
export function backMerge({ cwd = process.cwd(), remote = "origin", tries = 3 } = {}) {
  let result;
  for (let i = 0; i < tries; i += 1) {
    result = attempt(cwd, remote);
    if (result.status !== "rejected") return result;
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = backMerge();
  console.log(JSON.stringify(result));
  if (result.status === "conflict") {
    console.error(`main does not merge cleanly into rc (${result.files.join(", ")}): merge it by hand through a PR to rc.`);
    process.exit(2);
  }
  if (result.status === "rejected") process.exit(1);
}
