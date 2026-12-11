import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createTestTempRoots } from "./test-temp-root.mjs";

function scratchParent() {
  return mkdtempSync(path.join(os.tmpdir(), "ttr-"));
}

test("create() makes a fresh root under the parent with the given prefix", () => {
  const parent = scratchParent();
  try {
    const roots = createTestTempRoots({ parent, prefix: "pv-" });
    const root = roots.create();
    assert.ok(existsSync(root));
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^pv-/);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("remove() deletes the root, including read-only directories left by fixtures", () => {
  const parent = scratchParent();
  try {
    const roots = createTestTempRoots({ parent, prefix: "pv-" });
    const root = roots.create();
    const locked = path.join(root, "t", "fixture", "nested");
    mkdirSync(locked, { recursive: true });
    writeFileSync(path.join(locked, "part-0.bin"), "x");
    chmodSync(locked, 0o555);
    chmodSync(path.dirname(locked), 0o555);

    roots.remove(root);

    assert.equal(existsSync(root), false);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("removeAll() deletes every root still tracked", () => {
  const parent = scratchParent();
  try {
    const roots = createTestTempRoots({ parent, prefix: "pv-" });
    const first = roots.create();
    const second = roots.create();
    roots.remove(first);

    roots.removeAll();

    assert.equal(existsSync(second), false);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("keep mode leaves roots on disk for debugging", () => {
  const parent = scratchParent();
  try {
    const roots = createTestTempRoots({ parent, prefix: "pv-", keep: true });
    const root = roots.create();

    roots.remove(root);
    roots.removeAll();

    assert.ok(existsSync(root));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("remove() never throws on a root that is already gone", () => {
  const parent = scratchParent();
  try {
    const roots = createTestTempRoots({ parent, prefix: "pv-" });
    const root = roots.create();
    rmSync(root, { recursive: true, force: true });

    assert.doesNotThrow(() => roots.remove(root));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
