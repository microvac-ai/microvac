import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// MON-1762 regression: the installed @paperclipai/server npm package only
// ships the directories listed in its package.json "files" array. The
// Archify thin plugin reads its sha256-pinned distribution manifest from
// `doc/archify-distribution/archive-files.json` at runtime
// (server/src/services/archify-run.ts, MANIFEST_PATH). Before this fix,
// "doc/" was missing from "files", so every production install silently
// shipped a package without that manifest and every Archify run refused
// with `distribution_fetch_failed` — reproduced on Antoine's instance
// (rc.96) by clicking the Archify page for a project.
describe("server package.json files (MON-1762: Archify manifest must ship)", () => {
  it("includes doc/archify-distribution so archive-files.json reaches the published package", async () => {
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const pkg = JSON.parse(await readFile(path.join(serverRoot, "package.json"), "utf8")) as { files: string[] };

    expect(pkg.files).toContain("doc/archify-distribution");

    // Sanity: the manifest this entry is meant to ship actually exists and
    // matches the schema runArchifyOnWorkspace expects (source + whole-zip
    // sha256 + a files[] array of {path, sha256, size} — not a {version,
    // files: Record<path, sha256>} shape some earlier draft assumed).
    const manifest = JSON.parse(
      await readFile(path.join(serverRoot, "doc", "archify-distribution", "archive-files.json"), "utf8"),
    ) as { source: string; sha256: string; files: Array<{ path: string; sha256: string; size: number }> };
    expect(manifest.source).toMatch(/^https:\/\/github\.com\/tt-a1i\/archify\/releases\/download\//);
    expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files.length).toBeGreaterThan(0);
    expect(manifest.files[0]).toEqual(expect.objectContaining({ path: expect.any(String), sha256: expect.any(String) }));
  });
});
