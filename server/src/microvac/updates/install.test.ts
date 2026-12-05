import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectInstallMode, managedInstallLayout, resolveCliEntry } from "./install.js";
import { createUpdateProcessLauncher, tailOfLog } from "./process.js";
import { createUpdateRegistry } from "./registry.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "microvac-updates-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("managed install layout", () => {
  it("is managed only when the server runs from a payload of the store", () => {
    const home = tempDir();
    const layout = managedInstallLayout(home);
    const serverFile = path.join(layout.installsPath, "npm", "0.1.0-rc.20", "node_modules", "@microvac", "server", "dist", "index.js");
    expect(detectInstallMode(layout, serverFile)).toBe("source");
    fs.mkdirSync(path.dirname(serverFile), { recursive: true });
    fs.writeFileSync(serverFile, "");
    fs.writeFileSync(layout.manifestPath, "{}");
    expect(detectInstallMode(layout, serverFile)).toBe("managed");
    expect(detectInstallMode(layout, path.join(home, "checkout", "server", "dist", "index.js"))).toBe("source");
  });

  it("finds the Microvac CLI, then the upstream one", () => {
    const layout = managedInstallLayout(tempDir());
    expect(resolveCliEntry(layout)).toBeNull();
    const upstream = path.join(layout.currentPath, "node_modules", "paperclipai", "dist", "index.js");
    fs.mkdirSync(path.dirname(upstream), { recursive: true });
    fs.writeFileSync(upstream, "");
    expect(resolveCliEntry(layout)).toBe(upstream);
  });
});

describe("update registry", () => {
  it("reads the channel's dist-tag and whether the server package resolves", async () => {
    const urls: string[] = [];
    const fetchStub = (async (url: string) => {
      urls.push(url);
      if (url.endsWith("/@microvac%2fcli")) return new Response(JSON.stringify({ "dist-tags": { latest: "0.1.0", beta: "0.2.0-rc.21" } }));
      return new Response("", { status: url.includes("0.2.0-rc.21") ? 404 : 200 });
    }) as typeof fetch;
    const registry = createUpdateRegistry({ fetch: fetchStub, env: {} });
    expect(await registry.latest("beta")).toEqual({ version: "0.2.0-rc.21", installable: false });
    expect(await registry.latest("stable")).toEqual({ version: "0.1.0", installable: true });
    expect(urls).toContain("https://registry.npmjs.org/@microvac%2fserver/0.1.0");
  });

  it("offers a newer stable release on the beta channel", async () => {
    // Right after a stable release, `beta` still names the last rc, which is older.
    const fetchStub = (async (url: string) => {
      if (url.endsWith("/@microvac%2fcli")) return new Response(JSON.stringify({ "dist-tags": { latest: "0.1.0", beta: "0.1.0-rc.31" } }));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const registry = createUpdateRegistry({ fetch: fetchStub, env: {} });
    expect(await registry.latest("beta")).toEqual({ version: "0.1.0", installable: true });
    expect(await registry.latest("stable")).toEqual({ version: "0.1.0", installable: true });
  });

  it("falls back to the newest installable version while the newest server package is not downloadable", async () => {
    // npm moves `beta` to rc.10 minutes before @microvac/server@rc.10 resolves:
    // rc.9, already downloadable, must stay on offer meanwhile.
    const fetchStub = (async (url: string) => {
      if (url.endsWith("/@microvac%2fcli")) {
        return new Response(JSON.stringify({
          "dist-tags": { latest: "0.1.1", beta: "0.2.0-rc.10" },
          versions: { "0.1.1": {}, "0.2.0-rc.8": {}, "0.2.0-rc.9": {}, "0.2.0-rc.10": {} },
        }));
      }
      return new Response("", { status: url.endsWith("/0.2.0-rc.10") ? 404 : 200 });
    }) as typeof fetch;
    const registry = createUpdateRegistry({ fetch: fetchStub, env: {} });
    expect(await registry.latest("beta")).toEqual({ version: "0.2.0-rc.9", installable: true, pendingVersion: "0.2.0-rc.10" });
  });

  it("never falls back to a prerelease on the stable channel", async () => {
    const fetchStub = (async (url: string) => {
      if (url.endsWith("/@microvac%2fcli")) {
        return new Response(JSON.stringify({
          "dist-tags": { latest: "0.2.0", beta: "0.2.0" },
          versions: { "0.1.1": {}, "0.2.0-rc.10": {}, "0.2.0": {} },
        }));
      }
      return new Response("", { status: url.endsWith("/0.2.0") ? 404 : 200 });
    }) as typeof fetch;
    const registry = createUpdateRegistry({ fetch: fetchStub, env: {} });
    expect(await registry.latest("stable")).toEqual({ version: "0.1.1", installable: true, pendingVersion: "0.2.0" });
  });

  it("keeps the stable channel on the latest dist-tag, never on beta", async () => {
    const fetchStub = (async (url: string) => {
      if (url.endsWith("/@microvac%2fcli")) return new Response(JSON.stringify({ "dist-tags": { latest: "0.1.0-rc.14", beta: "0.1.0-rc.31" } }));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const registry = createUpdateRegistry({ fetch: fetchStub, env: {} });
    expect(await registry.latest("stable")).toEqual({ version: "0.1.0-rc.14", installable: true });
  });

  it("returns no release notes when GitHub has none", async () => {
    const registry = createUpdateRegistry({ fetch: (async () => new Response("", { status: 404 })) as typeof fetch, env: {} });
    expect(await registry.releaseNotes("0.1.0")).toEqual({ body: null, url: null });
  });

  it("still links the release when GitHub refuses to answer (rate limit, outage)", async () => {
    const limited = createUpdateRegistry({ fetch: (async () => new Response("{}", { status: 403 })) as typeof fetch, env: {} });
    expect(await limited.releaseNotes("0.1.0-rc.27")).toEqual({
      body: null,
      url: "https://github.com/microvac-ai/microvac/releases/tag/microvac-v0.1.0-rc.27",
    });
    const offline = createUpdateRegistry({ fetch: (async () => { throw new Error("offline"); }) as typeof fetch, env: { MICROVAC_RELEASES_REPO: "acme/fork" } });
    expect((await offline.releaseNotes("0.2.0")).url).toBe("https://github.com/acme/fork/releases/tag/microvac-v0.2.0");
  });
});

describe("update process", () => {
  it("runs detached, keeps its output and its exit code", async () => {
    const launcher = createUpdateProcessLauncher({ runDir: tempDir(), useSystemd: false });
    const handle = await launcher.start({ runId: "r1", args: ["/bin/sh", "-c", "echo installing; echo failed >&2; exit 3"], env: { PATH: process.env.PATH } });
    let outcome = await launcher.outcome(handle);
    for (let attempt = 0; attempt < 50 && outcome.exitCode === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      outcome = await launcher.outcome(handle);
    }
    expect(outcome).toEqual({ exitCode: 3, lost: false });
    expect(launcher.logTail(handle, 10)).toEqual(["installing", "failed"]);
  });

  it("drops colours and bare spinner frames from the log", () => {
    expect(tailOfLog("\u001b[32m✔\u001b[0m done\n◐  \n\nlast", 2)).toEqual(["✔ done", "last"]);
  });

  it("keeps the last redraw of a spinner line and drops the banner", () => {
    const spinner = ["◒  Creating database backup", "◐  Creating database backup.", "◇  Backup saved (97.9K)"].join("\u001b[1G\u001b[J");
    const log = ["██████╗  █████╗", "╚═╝     ╚═╝", "  ───────", "  The app", spinner, "◒  Installing\r◇  Installed", "Done"].join("\n");
    expect(tailOfLog(log, 10)).toEqual(["  The app", "◇  Backup saved (97.9K)", "◇  Installed", "Done"]);
  });
});
