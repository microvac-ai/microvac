import { describe, expect, it, vi } from "vitest";
import type { CommandRunner } from "../commands/install.js";
import { assertPayloadPublished, pinnedWorkspacePackages } from "../payload-published.js";

const options = { packageName: "@microvac/cli", npmScope: "@microvac", registry: "https://registry.npmjs.org/" };
const cliDependencies = {
  zod: "^4.6.6",
  "@paperclipai/server": "npm:@microvac/server@0.1.0-rc.33",
  "@paperclipai/shared": "npm:@microvac/shared@0.1.0-rc.33",
  "@paperclipai/old": "npm:@microvac/old@0.1.0-rc.12",
};

function registry(published: Record<string, string>): CommandRunner {
  return vi.fn<CommandRunner>(async (_file, args) => {
    const [, spec, field] = args;
    if (spec === "@microvac/cli@0.1.0-rc.33" && field === "dependencies") return { stdout: JSON.stringify(cliDependencies), stderr: "" };
    if (published[spec]) return { stdout: JSON.stringify(published[spec]), stderr: "" };
    throw Object.assign(new Error(`npm error code E404 ${spec}`), { code: 1 });
  });
}

describe("payload published check", () => {
  it("lists the workspace packages pinned at the target version", () => {
    expect(pinnedWorkspacePackages(cliDependencies, "0.1.0-rc.33", "@microvac")).toEqual([
      "@microvac/server@0.1.0-rc.33",
      "@microvac/shared@0.1.0-rc.33",
    ]);
    expect(pinnedWorkspacePackages({ "@microvac/server": "0.2.0" }, "0.2.0", "@microvac")).toEqual(["@microvac/server@0.2.0"]);
    expect(pinnedWorkspacePackages("2.0.0", "2.0.0", "@microvac")).toEqual([]);
  });

  it("passes when every pinned package is on the registry", async () => {
    const run = registry({ "@microvac/server@0.1.0-rc.33": "0.1.0-rc.33", "@microvac/shared@0.1.0-rc.33": "0.1.0-rc.33" });
    await expect(assertPayloadPublished("0.1.0-rc.33", run, options)).resolves.toBeUndefined();
  });

  it("names the packages that are not downloadable yet", async () => {
    const run = registry({ "@microvac/shared@0.1.0-rc.33": "0.1.0-rc.33" });
    await expect(assertPayloadPublished("0.1.0-rc.33", run, options)).rejects.toThrow(
      /@microvac\/server@0\.1\.0-rc\.33 cannot be downloaded from npm yet.*Nothing was changed/,
    );
  });
});
