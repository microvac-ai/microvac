import assert from "node:assert/strict";
import test from "node:test";

import { getReleasePackages } from "../release-package-map.mjs";
import { distTagForBranch, finalizePublishManifest, publishArgs } from "./publish-npm.mjs";
import { publishName } from "./rename-packages.mjs";

test("maps release branches to npm dist-tags", () => {
  assert.equal(distTagForBranch("main"), "latest");
  assert.equal(distTagForBranch("rc"), "beta");
  assert.throws(() => distTagForBranch("feat/x"), /no npm dist-tag for branch feat\/x/);
});

test("renames a packed manifest, drops dev dependencies and pins the repository", () => {
  const out = finalizePublishManifest({
    name: "@paperclipai/db",
    version: "0.1.0-rc.13",
    dependencies: { "@paperclipai/shared": "0.1.0-rc.13", postgres: "^3.4.0" },
    devDependencies: { "@paperclipai/test-utils": "workspace:*", vitest: "^4.0.0" },
  });
  assert.equal(out.name, "@microvac/db");
  assert.equal(out.devDependencies, undefined);
  assert.deepEqual(out.dependencies, { "@paperclipai/shared": "npm:@microvac/shared@0.1.0-rc.13", postgres: "^3.4.0" });
  // npm provenance refuses a package whose repository does not match the workflow repository.
  assert.deepEqual(out.repository, { type: "git", url: "https://github.com/microvac-ai/microvac" });
});

test("publishes stable releases with provenance on the channel dist-tag, never running lifecycle scripts", () => {
  assert.deepEqual(publishArgs("/tmp/stage", "latest"), [
    "publish", "/tmp/stage", "--tag", "latest", "--access", "public", "--provenance", "--ignore-scripts",
  ]);
  assert.deepEqual(publishArgs("/tmp/stage", "latest", { dryRun: true }), [
    "publish", "/tmp/stage", "--tag", "latest", "--access", "public", "--ignore-scripts", "--dry-run",
  ]);
});

// A Sigstore (Rekor) outage must not stop an rc: prereleases carry no provenance.
test("publishes prereleases without provenance", () => {
  assert.deepEqual(publishArgs("/tmp/stage", "beta"), [
    "publish", "/tmp/stage", "--tag", "beta", "--access", "public", "--ignore-scripts",
  ]);
});

test("every release package has a published name", () => {
  const unnamed = getReleasePackages().map((pkg) => pkg.name).filter((name) => publishName(name) === null);
  assert.deepEqual(unnamed, []);
});
