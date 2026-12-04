import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { backMerge, mergeChangelogs } from "./back-merge-main.mjs";

const RC = "# [0.1.0-rc.2](x) (d)\n\n* rc two\n\n# [0.1.0-rc.1](x) (d)\n\n* rc one\n";
const MAIN = "## [0.1.1](x) (d)\n\n* hotfix\n\n# [0.1.0](x) (d)\n\n* stable\n\n# [0.1.0-rc.1](x) (d)\n\n* rc one\n";

test("prepends the stable sections rc lacks, in main's order, and keeps rc's history", () => {
  assert.equal(
    mergeChangelogs(RC, MAIN),
    "## [0.1.1](x) (d)\n\n* hotfix\n\n# [0.1.0](x) (d)\n\n* stable\n\n" + RC,
  );
});

test("leaves rc's changelog unchanged when it already has every main section", () => {
  assert.equal(mergeChangelogs(RC, "# [0.1.0-rc.1](x) (d)\n\n* rc one\n"), RC);
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function repo() {
  const origin = mkdtempSync(join(tmpdir(), "bm-origin-"));
  git(origin, "init", "-q", "--bare", "-b", "main");
  const work = mkdtempSync(join(tmpdir(), "bm-work-"));
  git(work, "clone", "-q", origin, ".");
  git(work, "config", "user.email", "t@t");
  git(work, "config", "user.name", "t");
  const commit = (file, content, msg) => {
    writeFileSync(join(work, file), content);
    git(work, "add", file);
    git(work, "commit", "-q", "-m", msg);
  };
  commit("CHANGELOG.md", "# [0.1.0-rc.1](x) (d)\n\n* rc one\n", "chore(release): 0.1.0-rc.1");
  commit("app.txt", "base\n", "feat: base");
  git(work, "push", "-q", "origin", "main");
  git(work, "checkout", "-q", "-b", "rc");
  commit("CHANGELOG.md", RC, "chore(release): 0.1.0-rc.2");
  commit("feature.txt", "rc\n", "feat: rc only");
  git(work, "push", "-q", "origin", "rc");
  git(work, "checkout", "-q", "main");
  commit("CHANGELOG.md", MAIN, "chore(release): 0.1.1");
  git(work, "tag", "v0.1.1");
  git(work, "push", "-q", "origin", "main", "--tags");
  return { origin, work, commit };
}

test("merges main into rc with a merge commit, resolving the changelog, so the stable tag is reachable", () => {
  const { origin, work } = repo();
  const result = backMerge({ cwd: work });
  assert.equal(result.status, "merged");
  const check = mkdtempSync(join(tmpdir(), "bm-check-"));
  git(check, "clone", "-q", "-b", "rc", origin, ".");
  git(check, "merge-base", "--is-ancestor", "v0.1.1", "HEAD");
  assert.equal(git(check, "rev-list", "--parents", "-n1", "HEAD").split(" ").length, 3);
  assert.equal(readFileSync(join(check, "CHANGELOG.md"), "utf8"), mergeChangelogs(RC, MAIN));
  assert.equal(readFileSync(join(check, "feature.txt"), "utf8"), "rc\n");
});

test("does nothing when rc already contains main", () => {
  const { work } = repo();
  backMerge({ cwd: work });
  assert.equal(backMerge({ cwd: work }).status, "up-to-date");
});

test("aborts without pushing when a file other than the changelog conflicts", () => {
  const { origin, work, commit } = repo();
  git(work, "checkout", "-q", "rc");
  commit("app.txt", "rc side\n", "fix: rc side");
  git(work, "push", "-q", "origin", "rc");
  git(work, "checkout", "-q", "main");
  commit("app.txt", "main side\n", "fix: main side");
  git(work, "push", "-q", "origin", "main");
  const before = git(work, "ls-remote", origin, "refs/heads/rc");
  const result = backMerge({ cwd: work });
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.files, ["app.txt"]);
  assert.equal(git(work, "ls-remote", origin, "refs/heads/rc"), before);
});
