import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginInstaller, PluginInstallError, type CommandRunner } from "./installer.js";

const integrity = "sha512-reviewed";

function fakeNpm(view: Record<string, unknown> | null, options: { installFails?: boolean } = {}) {
  const calls: string[][] = [];
  const run: CommandRunner = async (_command, args) => {
    calls.push(args);
    if (args[0] === "view") {
      if (!view) throw Object.assign(new Error("npm view failed"), { stderr: "npm error 404 Not Found\n" });
      return { stdout: JSON.stringify(view) };
    }
    if (options.installFails) throw Object.assign(new Error("npm install failed"), { stderr: "npm error ERESOLVE\n" });
    return { stdout: "" };
  };
  return { run, calls };
}

describe("PluginInstaller", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });
  const tempDir = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "microvac-install-"));
    dirs.push(dir);
    return dir;
  };
  const published = {
    name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", "dist.integrity": integrity,
    scripts: { postinstall: "node setup.js", test: "vitest" },
  };

  it("refuses anything but a package name and an exact version", async () => {
    const installer = new PluginInstaller({ dir: await tempDir(), run: fakeNpm(published).run });
    for (const [name, version] of [["@acme/cordis-ci", "^1.2.3"], ["@acme/cordis-ci", "latest"], ["@acme/cordis-ci", "1.2"], ["https://x/y.tgz", "1.0.0"], ["../evil", "1.0.0"], ["Acme", "1.0.0"]]) {
      await expect(installer.inspect(name, version)).rejects.toMatchObject({ code: "invalid_spec" });
    }
  });

  it("shows the exact version, integrity and the install scripts it would skip", async () => {
    const npm = fakeNpm(published);
    const installer = new PluginInstaller({ dir: await tempDir(), run: npm.run });
    expect(await installer.inspect("@acme/cordis-ci", "1.2.3")).toEqual({
      name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", integrity, installScripts: ["postinstall"],
      ecosystem: "custom", attestationsUrl: null,
    });
    expect(npm.calls[0].slice(0, 2)).toEqual(["view", "@acme/cordis-ci@1.2.3"]);
  });

  it("reads the ecosystem from keywords and the provenance attestations URL", async () => {
    const attestations = "https://registry.npmjs.org/-/npm/v1/attestations/@acme/cordis-ci@1.2.3";
    const installer = new PluginInstaller({
      dir: await tempDir(),
      run: fakeNpm({ ...published, keywords: ["cordis", "microvac-plugin"], "dist.attestations": { url: attestations } }).run,
    });
    expect(await installer.inspect("@acme/cordis-ci", "1.2.3")).toMatchObject({ ecosystem: "microvac", attestationsUrl: attestations });
  });

  it("reports an unpublished version", async () => {
    const installer = new PluginInstaller({ dir: await tempDir(), run: fakeNpm(null).run });
    await expect(installer.inspect("@acme/cordis-ci", "9.9.9")).rejects.toThrow(/404 Not Found/);
  });

  it("installs the pinned version with scripts skipped, in the config directory's own package scope", async () => {
    const dir = await tempDir();
    const npm = fakeNpm(published);
    await new PluginInstaller({ dir, run: npm.run }).install("@acme/cordis-ci", "1.2.3", integrity);
    const install = npm.calls.find((args) => args[0] === "install")!;
    expect(install).toEqual(["install", "@acme/cordis-ci@1.2.3", "--save-exact", "--no-audit", "--no-fund", "--omit=dev", "--ignore-scripts"]);
    expect(JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"))).toMatchObject({ private: true });
  });

  it("runs install scripts only when the instance allows them", async () => {
    const npm = fakeNpm(published);
    await new PluginInstaller({ dir: await tempDir(), run: npm.run, allowInstallScripts: true }).install("@acme/cordis-ci", "1.2.3", integrity);
    expect(npm.calls.find((args) => args[0] === "install")).not.toContain("--ignore-scripts");
  });

  it("refuses a package that changed since it was reviewed", async () => {
    const npm = fakeNpm(published);
    const installer = new PluginInstaller({ dir: await tempDir(), run: npm.run });
    await expect(installer.install("@acme/cordis-ci", "1.2.3", "sha512-other")).rejects.toMatchObject({ code: "integrity_mismatch" });
    expect(npm.calls.some((args) => args[0] === "install")).toBe(false);
  });

  it("reports npm's last error line when the install fails", async () => {
    const installer = new PluginInstaller({ dir: await tempDir(), run: fakeNpm(published, { installFails: true }).run });
    const error = await installer.install("@acme/cordis-ci", "1.2.3", integrity).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PluginInstallError);
    expect(error).toMatchObject({ code: "install_failed", message: expect.stringContaining("ERESOLVE") });
  });
});
