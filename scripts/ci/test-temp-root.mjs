import { chmodSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";

// Test fixtures sometimes strip write permission from directories (restore and
// sandbox tests), which makes a plain recursive rm fail with EACCES. Restore
// owner write on every directory first so the whole tree can be deleted.
function makeTreeWritable(dir) {
  let entries;
  try {
    chmodSync(dir, 0o700);
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) makeTreeWritable(path.join(dir, entry.name));
  }
}

function removeTree(root) {
  try {
    rmSync(root, { recursive: true, force: true });
    return;
  } catch {
    // Fall through: retry once after restoring permissions.
  }
  try {
    if (!lstatSync(root).isDirectory()) return;
  } catch {
    return;
  }
  makeTreeWritable(root);
  try {
    rmSync(root, { recursive: true, force: true });
  } catch (error) {
    console.warn(`[test:run] could not remove temp root ${root}: ${error.message}`);
  }
}

/**
 * Tracks the per-invocation temp roots created by the Vitest wrapper so they
 * are deleted when the invocation ends instead of piling up in /tmp (a tmpfs
 * on most hosts, so leaked fixtures consume RAM and swap).
 */
export function createTestTempRoots({ parent, prefix, keep = false }) {
  const live = new Set();
  return {
    create() {
      // Production workspace/security checks reject symlink aliases. In
      // particular /tmp is /private/tmp on macOS, so use the canonical path.
      const root = realpathSync(mkdtempSync(path.join(parent, prefix)));
      live.add(root);
      return root;
    },
    remove(root) {
      if (keep) return;
      live.delete(root);
      removeTree(root);
    },
    removeAll() {
      if (keep) return;
      for (const root of [...live]) this.remove(root);
    },
  };
}
