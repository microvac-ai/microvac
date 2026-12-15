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
  isOtherInstallOfSameSkill,
  releaseOtherInstallSkillLink,
} from "./fleet-skills.js";

// ADR 0038: fleet skills and the paperclip-guard plugin ship with the adapter,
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
    expect((await fs.lstat(path.join(home, ".hermes", "plugins", "paperclip-guard"))).isSymbolicLink()).toBe(true);
  });
});
