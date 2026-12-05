#!/usr/bin/env node
// Runs after semantic-release in quality-release. semantic-release exits 0
// without publishing when the branch moved during the run ("local branch is
// behind the remote one") or when it found nothing to release, so a green run
// could hide a lost release. This step makes the outcome explicit:
//   - a tag was created                       -> ok
//   - no releasable commit since the last tag -> ok
//   - the branch moved since this commit      -> ok, the newer push's run releases it
//   - otherwise                               -> fail: releasable commits, no release
// Usage: node scripts/microvac/release-outcome.mjs <branch> <tag-count-before>
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TAG_GLOB = "microvac-v*";
const RELEASABLE = /^(feat|fix|perf)(\([^)]*\))?!?:|^[a-z]+(\([^)]*\))?!:|BREAKING CHANGE/m;

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function tagCount(cwd) {
  const tags = git(cwd, "tag", "-l", TAG_GLOB);
  return tags ? tags.split("\n").length : 0;
}

/** Commit messages reachable from `sha` and not from the last microvac tag on its branch. */
function messagesSinceLastTag(cwd, sha) {
  let range = sha;
  try {
    range = `${git(cwd, "describe", "--tags", "--abbrev=0", "--match", TAG_GLOB, sha)}..${sha}`;
  } catch {
    // No tag yet: everything is unreleased.
  }
  const log = git(cwd, "log", "--format=%B%x00", range);
  return log.split("\0").map((m) => m.trim()).filter(Boolean);
}

export function releaseOutcome({ cwd, branch, sha, tagsBefore }) {
  if (tagCount(cwd) > tagsBefore) return { ok: true, message: "release published" };
  const releasable = messagesSinceLastTag(cwd, sha).filter((m) => RELEASABLE.test(m));
  if (releasable.length === 0) return { ok: true, message: "no releasable commit since the last release" };
  git(cwd, "fetch", "-q", "origin", branch);
  const remote = git(cwd, "rev-parse", `origin/${branch}`);
  if (remote !== sha && git(cwd, "merge-base", sha, remote) === sha) {
    return { ok: true, message: `${branch} moved to ${remote.slice(0, 10)} during this run; the run for that push releases these commits` };
  }
  return {
    ok: false,
    message: `semantic-release published nothing although ${releasable.length} releasable commit(s) are unreleased on ${branch}. `
      + "Read the semantic-release log above, fix the cause, then re-run this job.",
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [branch, before] = process.argv.slice(2);
  const cwd = process.cwd();
  const sha = process.env.GITHUB_SHA || git(cwd, "rev-parse", "HEAD");
  const outcome = releaseOutcome({ cwd, branch, sha, tagsBefore: Number(before) });
  console.log(`${outcome.ok ? "::notice::" : "::error::"}${outcome.message}`);
  if (!outcome.ok) process.exit(1);
}
