import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { createServerAdapter } from "../../index.js";
import {
  FLEET_PLUGIN_NAMES,
  FLEET_PLUGINS_ROOT,
  FLEET_SKILL_NAMES,
  FLEET_SKILLS_ROOT,
  ensureFleetLinks,
  ensureOwnedLink,
  ensurePluginsEnabled,
  isOtherInstallOfSameSkill,
  releaseOtherInstallSkillLink,
} from "./fleet-skills.js";

// ADR 0038: fleet skills and the microvac-guard plugin ship with the adapter,
// and a link to another install of the same packaged skill is replaced
// instead of failing the run as "occupied by another installation".

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-fleet-"));
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

async function skillDir(...parts: string[]): Promise<string> {
  const dir = path.join(home, ...parts);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "SKILL.md"), `# ${parts.join("/")}\n`, "utf8");
  return dir;
}

const install = (version: string) =>
  ["cli", "installs", "npm", version, "node_modules", "@paperclipai", "server", "skills", "paperclip"];

describe("packaged fleet assets", () => {
  test("every fleet skill and plugin exists in the package", async () => {
    for (const name of FLEET_SKILL_NAMES) {
      expect((await fs.stat(path.join(FLEET_SKILLS_ROOT, name, "SKILL.md"))).isFile()).toBe(true);
    }
    for (const name of FLEET_PLUGIN_NAMES) {
      expect((await fs.stat(path.join(FLEET_PLUGINS_ROOT, name, "plugin.yaml"))).isFile()).toBe(true);
      expect((await fs.stat(path.join(FLEET_PLUGINS_ROOT, name, "__init__.py"))).isFile()).toBe(true);
    }
  });

  test("the package publishes the plugins directory", async () => {
    const pkg = JSON.parse(await fs.readFile(new URL("../../../package.json", import.meta.url), "utf8"));
    expect(pkg.files).toEqual(expect.arrayContaining(["skills", "plugins"]));
  });
});

describe("isOtherInstallOfSameSkill", () => {
  test("a previous install of the same packaged skill matches", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    const previous = await skillDir(...install("0.2.0-rc.93"));
    expect(await isOtherInstallOfSameSkill(previous, current)).toBe(true);
  });

  test("a path through cli/current that resolves to the source matches", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    await fs.symlink(path.join(home, "cli", "installs", "npm", "0.2.0-rc.94"), path.join(home, "cli", "current"));
    const viaCurrent = path.join(home, "cli", "current", "node_modules", "@paperclipai", "server", "skills", "paperclip");
    expect(await isOtherInstallOfSameSkill(viaCurrent, current)).toBe(true);
  });

  test("another skill, a repo copy or the source itself do not match", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    const other = await skillDir("cli", "installs", "npm", "0.2.0-rc.93", "node_modules", "@paperclipai", "server", "skills", "complain");
    const repoCopy = await skillDir("company-os", "skills", "paperclip");
    expect(await isOtherInstallOfSameSkill(other, current)).toBe(false);
    expect(await isOtherInstallOfSameSkill(repoCopy, current)).toBe(false);
    expect(await isOtherInstallOfSameSkill(current, current)).toBe(false);
  });
});

describe("releaseOtherInstallSkillLink", () => {
  test("removes only a link to another install of the same skill", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    const previous = await skillDir(...install("0.2.0-rc.93"));
    const skills = path.join(home, ".hermes", "skills");
    await fs.mkdir(skills, { recursive: true });
    await fs.symlink(previous, path.join(skills, "paperclip"));
    expect(await releaseOtherInstallSkillLink(current, path.join(skills, "paperclip"))).toBe(true);
    expect(await fs.lstat(path.join(skills, "paperclip")).catch(() => null)).toBeNull();

    const foreign = await skillDir("elsewhere", "paperclip");
    await fs.symlink(foreign, path.join(skills, "paperclip"));
    expect(await releaseOtherInstallSkillLink(current, path.join(skills, "paperclip"))).toBe(false);
    expect(await fs.readlink(path.join(skills, "paperclip"))).toBe(foreign);
  });
});

describe("ensureOwnedLink", () => {
  test("creates, keeps, replaces any symlink and never touches a real directory", async () => {
    const source = await skillDir("pkg", "skills", "paperclip-hot-path");
    const repoCopy = await skillDir("company-os", "skills", "paperclip-hot-path");
    const target = path.join(home, ".hermes", "skills", "paperclip-hot-path");

    expect(await ensureOwnedLink(source, target)).toBe("created");
    expect(await ensureOwnedLink(source, target)).toBe("kept");

    await fs.unlink(target);
    await fs.symlink(repoCopy, target);
    expect(await ensureOwnedLink(source, target)).toBe("replaced");
    expect(await fs.readlink(target)).toBe(source);

    await fs.unlink(target);
    await fs.symlink(path.join(home, "gone"), target);
    expect(await ensureOwnedLink(source, target)).toBe("replaced");

    await fs.unlink(target);
    await fs.mkdir(target);
    expect(await ensureOwnedLink(source, target)).toBe("skipped-real-directory");
    expect((await fs.lstat(target)).isDirectory()).toBe(true);
  });

  test("a missing source leaves the profile alone", async () => {
    const target = path.join(home, ".hermes", "skills", "x");
    expect(await ensureOwnedLink(path.join(home, "missing"), target)).toBe("skipped-missing-source");
    expect(await fs.lstat(target).catch(() => null)).toBeNull();
  });
});

describe("ensureFleetLinks", () => {
  test("concurrent repairs of the same profile succeed", async () => {
    const hermesHome = path.join(home, ".hermes");
    const source = path.join(FLEET_PLUGINS_ROOT, "microvac-guard");
    const target = path.join(hermesHome, "plugins", "microvac-guard");
    await Promise.all(Array.from({ length: 8 }, () => ensureOwnedLink(source, target)));
    expect(await fs.readlink(target)).toBe(source);
  });

  test("concurrent repairs of the same fleet profile succeed", async () => {
    const hermesHome = path.join(home, ".hermes");
    const reports = await Promise.all(Array.from({ length: 8 }, () => ensureFleetLinks({}, hermesHome)));
    expect(reports.flat().filter((entry) => entry.result === "skipped-unreadable")).toEqual([]);
    expect(await fs.readlink(path.join(hermesHome, "plugins", "microvac-guard")))
      .toBe(path.join(FLEET_PLUGINS_ROOT, "microvac-guard"));
    expect(await fs.readFile(path.join(hermesHome, "config.yaml"), "utf8")).toContain("microvac-guard");
  });

  test("links the packaged skills and plugins into the profile", async () => {
    const hermesHome = path.join(home, ".hermes");
    const report = await ensureFleetLinks({}, hermesHome);
    expect(report.map((entry) => entry.result)).toEqual(report.map(() => "created"));
    for (const name of FLEET_SKILL_NAMES) {
      expect(await fs.readlink(path.join(hermesHome, "skills", name))).toBe(path.join(FLEET_SKILLS_ROOT, name));
    }
    for (const name of FLEET_PLUGIN_NAMES) {
      expect(await fs.readlink(path.join(hermesHome, "plugins", name))).toBe(path.join(FLEET_PLUGINS_ROOT, name));
    }
  });

  test("fleetSkills: false skips them", async () => {
    expect(await ensureFleetLinks({ fleetSkills: false }, path.join(home, ".hermes"))).toEqual([]);
    expect(await fs.readdir(home)).toEqual([]);
  });

  // ADR 0041: the guard plugin was renamed paperclip-guard -> microvac-guard.
  test("drops the paperclip-guard link it owns and enables microvac-guard", async () => {
    const hermesHome = path.join(home, ".hermes");
    const legacy = path.join(hermesHome, "plugins", "paperclip-guard");
    await fs.mkdir(path.dirname(legacy), { recursive: true });
    await fs.symlink(path.join(home, "old-install", "paperclip-guard"), legacy);
    await fs.writeFile(path.join(hermesHome, "config.yaml"), "plugins:\n  enabled:\n    - paperclip-guard\n");

    const report = await ensureFleetLinks({}, hermesHome);

    expect(await fs.lstat(legacy).catch(() => null)).toBeNull();
    expect(report).toContainEqual({ name: "paperclip-guard", kind: "legacy-plugin", result: "removed" });
    expect(report).toContainEqual({ name: "config.yaml", kind: "plugins-enabled", result: "updated" });
    expect(await fs.readFile(path.join(hermesHome, "config.yaml"), "utf8")).toBe("plugins:\n  enabled:\n    - microvac-guard\n");
  });

  test("keeps a real paperclip-guard directory: it is the operator's", async () => {
    const hermesHome = path.join(home, ".hermes");
    const legacy = path.join(hermesHome, "plugins", "paperclip-guard");
    await fs.mkdir(legacy, { recursive: true });

    const report = await ensureFleetLinks({}, hermesHome);

    expect((await fs.lstat(legacy)).isDirectory()).toBe(true);
    expect(report.some((entry) => entry.kind === "legacy-plugin")).toBe(false);
  });

  test("an unparsable config.yaml never fails the run and is left untouched", async () => {
    const hermesHome = path.join(home, ".hermes");
    await fs.mkdir(hermesHome, { recursive: true });
    const broken = "plugins: [unclosed\n";
    await fs.writeFile(path.join(hermesHome, "config.yaml"), broken);

    const report = await ensureFleetLinks({}, hermesHome);

    expect(report).toContainEqual({ name: "config.yaml", kind: "plugins-enabled", result: "skipped-invalid" });
    expect(await fs.readFile(path.join(hermesHome, "config.yaml"), "utf8")).toBe(broken);
  });
});

describe("ensurePluginsEnabled", () => {
  async function config(text: string | null): Promise<string> {
    const hermesHome = path.join(home, ".hermes");
    await fs.mkdir(hermesHome, { recursive: true });
    if (text !== null) await fs.writeFile(path.join(hermesHome, "config.yaml"), text);
    return hermesHome;
  }

  async function read(hermesHome: string): Promise<string> {
    return fs.readFile(path.join(hermesHome, "config.yaml"), "utf8");
  }

  test("replaces the former name in place and keeps comments and other keys", async () => {
    const hermesHome = await config([
      "# profile of Takumi",
      "model:",
      "  default: gpt-5.5 # pinned",
      "plugins:",
      "  enabled:",
      "    - honcho",
      "    - paperclip-guard # guard",
      "    - other",
      "  disabled:",
      "    - noisy",
      "",
    ].join("\n"));

    expect(await ensurePluginsEnabled(hermesHome)).toBe("updated");
    expect(await read(hermesHome)).toBe([
      "# profile of Takumi",
      "model:",
      "  default: gpt-5.5 # pinned",
      "plugins:",
      "  enabled:",
      "    - honcho",
      "    - microvac-guard # guard",
      "    - other",
      "  disabled:",
      "    - noisy",
      "",
    ].join("\n"));
    expect(await ensurePluginsEnabled(hermesHome)).toBe("unchanged");
  });

  test("drops paperclip-guard when microvac-guard is already listed", async () => {
    const hermesHome = await config("plugins:\n  enabled: [microvac-guard, paperclip-guard]\n");
    expect(await ensurePluginsEnabled(hermesHome)).toBe("updated");
    expect(await read(hermesHome)).toBe("plugins:\n  enabled: [ microvac-guard ]\n");
  });

  test("appends microvac-guard to an existing list", async () => {
    const hermesHome = await config("plugins:\n  enabled:\n    - honcho\n");
    expect(await ensurePluginsEnabled(hermesHome)).toBe("updated");
    expect(await read(hermesHome)).toBe("plugins:\n  enabled:\n    - honcho\n    - microvac-guard\n");
  });

  test("creates the plugins.enabled list when absent", async () => {
    const withoutPlugins = await config("model:\n  default: x\n");
    expect(await ensurePluginsEnabled(withoutPlugins)).toBe("updated");
    expect(await read(withoutPlugins)).toBe("model:\n  default: x\nplugins:\n  enabled:\n    - microvac-guard\n");

    await fs.writeFile(path.join(withoutPlugins, "config.yaml"), "plugins:\n  disabled: [a]\n");
    expect(await ensurePluginsEnabled(withoutPlugins)).toBe("updated");
    expect(await read(withoutPlugins)).toBe("plugins:\n  disabled: [ a ]\n  enabled:\n    - microvac-guard\n");
  });

  test("creates config.yaml when the profile has none", async () => {
    const hermesHome = await config(null);
    expect(await ensurePluginsEnabled(hermesHome)).toBe("created");
    expect(await read(hermesHome)).toBe("plugins:\n  enabled:\n    - microvac-guard\n");
  });

  test("leaves a config it cannot edit untouched", async () => {
    for (const text of ["- a list\n", "plugins: oops\n", "plugins:\n  enabled: microvac-guard\n", "a: [\n"]) {
      const hermesHome = await config(text);
      expect(await ensurePluginsEnabled(hermesHome)).toBe("skipped-invalid");
      expect(await read(hermesHome)).toBe(text);
    }
  });

  test("an unreadable config.yaml is skipped", async () => {
    const hermesHome = await config(null);
    await fs.mkdir(path.join(hermesHome, "config.yaml"));
    expect(await ensurePluginsEnabled(hermesHome)).toBe("skipped-unreadable");
  });
});

describe("skill sync", () => {
  function sync(source: string, extra: Record<string, unknown> = {}) {
    return createServerAdapter().syncSkills?.({
      adapterType: "hermes_local",
      agentId: "11111111-1111-4111-8111-111111111111",
      companyId: "5926fff8-eaaa-4f53-99b0-dcc7323e0aa7",
      config: {
        env: { HOME: home },
        microvacAgentSkill: false,
        paperclipRuntimeSkills: [{ key: "paperclipai/paperclip/paperclip", runtimeName: "paperclip", source, required: true }],
        paperclipSkillSync: { desiredSkills: ["paperclipai/paperclip/paperclip"] },
        ...extra,
      },
    }, ["paperclipai/paperclip/paperclip"]);
  }

  test("a link left by the previous install no longer fails the sync", async () => {
    const previous = await skillDir(...install("0.2.0-rc.93"));
    const current = await skillDir(...install("0.2.0-rc.94"));
    const target = path.join(home, ".hermes", "skills", "paperclip");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.symlink(previous, target);

    await sync(current);
    expect(await fs.readlink(target)).toBe(current);
  });

  test("a link to an unrelated installation still fails the sync", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    const foreign = await skillDir("elsewhere", "paperclip");
    const target = path.join(home, ".hermes", "skills", "paperclip");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.symlink(foreign, target);

    await expect(sync(current)).rejects.toThrow(/occupied by another installation/);
  });

  test("the sync also links the fleet skills and plugins", async () => {
    const current = await skillDir(...install("0.2.0-rc.94"));
    await sync(current);
    for (const name of FLEET_SKILL_NAMES) {
      expect((await fs.lstat(path.join(home, ".hermes", "skills", name))).isSymbolicLink()).toBe(true);
    }
    expect((await fs.lstat(path.join(home, ".hermes", "plugins", "microvac-guard"))).isSymbolicLink()).toBe(true);
  });
});
