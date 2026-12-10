import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcePathAllowed } from "../src/source-policy.js";

test("only relative TypeScript source paths outside sensitive directories are allowed", () => {
  assert.equal(sourcePathAllowed("src/service.ts"), true);
  for (const path of ["../outside.ts", "/etc/passwd.ts", "src/.env.ts", ".git/config.ts", "node_modules/pkg/index.ts", "src/private.key.ts", "src/file.js", "src\\file.ts", "src//file.ts"]) {
    assert.equal(sourcePathAllowed(path), false, path);
  }
});

test("rejects Windows drive-qualified paths", () => {
  assert.equal(sourcePathAllowed("C:/source/file.ts"), false);
  assert.equal(sourcePathAllowed("C:source.ts"), false);
});

test("rejects paths with embedded control characters", () => {
  assert.equal(sourcePathAllowed("src/hidden\0file.ts"), false);
  assert.equal(sourcePathAllowed("src/hidden\u0085file.ts"), false);
});
