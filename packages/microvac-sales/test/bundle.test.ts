import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildClientPlugin } from "../../../scripts/microvac/build-client-plugin.mjs";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const built = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");

describe("sales client bundle", () => {
  // lib/client.js is what the page loads; a source fix that is not rebuilt never reaches it.
  it("is the build of src/client.tsx (run `pnpm --filter @microvac/plugin-sales build:client`)", async () => {
    const { code } = await buildClientPlugin({ packageDir, write: false });
    expect(built).toBe(code);
  });

  it("keeps Microvac UI external and holds no secret value", () => {
    expect(built).toContain("@microvac/ui");
    expect(built).not.toMatch(/GUMROAD_ACCESS_TOKEN\s*[:=]\s*["'][^"']+["']/);
  });
});
