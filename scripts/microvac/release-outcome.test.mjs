import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { releaseOutcome, tagCount } from "./release-outcome.mjs";

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function repo() {
  const origin = mkdtempSync(join(tmpdir(), "ro-origin-"));
  git(origin, "init", "-q", "--bare", "-b", "rc");
  const work = mkdtempSync(join(tmpdir(), "ro-work-"));
  git(work, "clone", "-q", origin, ".");
  git(work, "config", "user.email", "t@t");
  git(work, "config", "user.name", "t");
  let n = 0;
  const commit = (msg) => {
    n += 1;
    writeFileSync(join(work, "f.txt"), String(n));
    git(work, "add", "f.txt");
    git(work, "commit", "-q", "-m", msg);
    return git(work, "rev-parse", "HEAD");
  };
  commit("chore(release): 0.1.0-rc.1");
  git(work, "tag", "microvac-v0.1.0-rc.1");
  git(work, "push", "-q", "origin", "rc", "--tags");
  return { work, commit, push: () => git(work, "push", "-q", "origin", "rc") };
}

test("ok when semantic-release created a tag", () => {
  const { work, commit } = repo();
  const sha = commit("feat: thing");
  const before = tagCount(work);
  git(work, "tag", "microvac-v0.1.0-rc.2");
  assert.equal(releaseOutcome({ cwd: work, branch: "rc", sha, tagsBefore: before }).ok, true);
});

test("ok when nothing releasable landed since the last tag", () => {
  const { work, commit, push } = repo();
  const sha = commit("docs: words");
  push();
  const outcome = releaseOutcome({ cwd: work, branch: "rc", sha, tagsBefore: tagCount(work) });
  assert.deepEqual(outcome, { ok: true, message: "no releasable commit since the last release" });
});

test("ok with a notice when the branch moved on during the run", () => {
  const { work, commit, push } = repo();
  const sha = commit("fix: bug");
  commit("feat: newer merge");
  push();
  const outcome = releaseOutcome({ cwd: work, branch: "rc", sha, tagsBefore: tagCount(work) });
  assert.equal(outcome.ok, true);
  assert.match(outcome.message, /rc moved to .* releases these commits/);
});

test("fails when releasable commits stayed unreleased on an unchanged branch", () => {
  const { work, commit, push } = repo();
  commit("feat(ui): card");
  const sha = commit("fix!: breaking");
  push();
  const outcome = releaseOutcome({ cwd: work, branch: "rc", sha, tagsBefore: tagCount(work) });
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /published nothing although 2 releasable commit\(s\)/);
});
