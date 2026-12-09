import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { createServerAdapter } from "../../index.js";
import { MICROVAC_SKILL_KEY, MICROVAC_SKILL_SOURCE } from "./agent-skill.js";
import { runSkillsDir } from "./run-skills-dir.js";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const COMPANY_ID = "22222222-2222-4222-8222-222222222222";

async function withHome(run: (home: string, source: string) => Promise<void>) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-skill-"));
  try {
    const source = path.join(home, "runtime-skills", "skills", "paperclip");
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, "SKILL.md"), "# Paperclip\n", "utf8");
    await run(home, source);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}

function sync(home: string, source: string, extra: Record<string, unknown> = {}) {
  return createServerAdapter().syncSkills?.({
    adapterType: "hermes_local",
    agentId: AGENT_ID,
    companyId: COMPANY_ID,
    config: {
      env: { HOME: home },
      paperclipRuntimeSkills: [{ key: "paperclipai/paperclip/paperclip", runtimeName: "paperclip", source }],
      ...extra,
    },
  }, []);
}

test("the bundled microvac skill exists", async () => {
  const skill = await fs.readFile(path.join(MICROVAC_SKILL_SOURCE, "SKILL.md"), "utf8");
  expect(skill).toMatch(/^---\nname: microvac\n/);
});

test("Hermes links the microvac skill instead of the upstream paperclip skill", async () => {
  await withHome(async (home, source) => {
    const snapshot = await sync(home, source);
    const skills = runSkillsDir(AGENT_ID);

    expect(snapshot?.desiredSkills).toContain(MICROVAC_SKILL_KEY);
    expect(snapshot?.desiredSkills).not.toContain("paperclipai/paperclip/paperclip");
    expect(await fs.realpath(path.join(skills, "microvac"))).toBe(await fs.realpath(MICROVAC_SKILL_SOURCE));
    await expect(fs.lstat(path.join(skills, "paperclip"))).rejects.toThrow();
  });
});

test("Hermes removes a stale paperclip link from an older install", async () => {
  await withHome(async (home, source) => {
    const skills = path.join(home, ".hermes", "skills");
    const oldInstall = path.join(home, "installs", "0.2.0-rc.3", "skills", "paperclip");
    await fs.mkdir(oldInstall, { recursive: true });
    await fs.mkdir(skills, { recursive: true });
    await fs.symlink(oldInstall, path.join(skills, "paperclip"));

    await sync(home, source);

    await expect(fs.lstat(path.join(skills, "paperclip"))).rejects.toThrow();
  });
});

test("Hermes keeps a user-owned paperclip directory", async () => {
  await withHome(async (home, source) => {
    const own = path.join(home, ".hermes", "skills", "paperclip");
    await fs.mkdir(own, { recursive: true });
    await fs.writeFile(path.join(own, "SKILL.md"), "# Mine\n", "utf8");

    await sync(home, source);

    expect(await fs.readFile(path.join(own, "SKILL.md"), "utf8")).toBe("# Mine\n");
  });
});

test("microvacAgentSkill: false keeps the upstream paperclip skill", async () => {
  await withHome(async (home, source) => {
    const snapshot = await sync(home, source, { microvacAgentSkill: false });

    expect(snapshot?.desiredSkills).toContain("paperclipai/paperclip/paperclip");
    expect(snapshot?.desiredSkills).not.toContain(MICROVAC_SKILL_KEY);
    expect((await fs.lstat(path.join(runSkillsDir(AGENT_ID), "paperclip"))).isSymbolicLink()).toBe(true);
  });
});
