import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createServerAdapter } from "../../index.js";
import { MICROVAC_SKILLS_DIR_ENV, profileReadsRunSkillsDir, runSkillsDir } from "./run-skills-dir.js";

// ADR 0028: Microvac skills reach Hermes as an external skills directory per
// agent (`skills.external_dirs: [${MICROVAC_SKILLS_DIR}]` in the profile), so
// a profile hired by several companies never has Microvac links in its own
// `skills/` directory.

const MON = "5926fff8-eaaa-4f53-99b0-dcc7323e0aa7";
const NEF = "10dd1bd5-01fa-4f83-a514-188c00e25e84";
const HARUKI_MON = "a05b27b5-80ca-4f52-92d3-c8eb46f31419";
const HARUKI_NEF = "05ff08b8-bca3-4983-899f-55702d230101";

let root: string;
let instance: string;
let profile: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-run-skills-"));
  vi.stubEnv("PAPERCLIP_HOME", path.join(root, "paperclip"));
  vi.stubEnv("PAPERCLIP_INSTANCE_ID", "default");
  instance = path.join(root, "paperclip", "instances", "default");
  profile = path.join(root, "profiles", "chief-of-staff");
  await fs.mkdir(path.join(profile, "skills"), { recursive: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

async function companySkill(companyId: string, name: string, body: string): Promise<string> {
  const source = path.join(instance, "skills", companyId, "__versions__", "v1", name);
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, "SKILL.md"), body, "utf8");
  return source;
}

function sync(agentId: string, companyId: string, skills: Array<{ name: string; source: string }>, desired = skills.map((s) => s.name)) {
  return createServerAdapter().syncSkills?.({
    adapterType: "hermes_local",
    agentId,
    companyId,
    config: {
      env: { HERMES_HOME: profile },
      microvacAgentSkill: false,
      paperclipRuntimeSkills: skills.map((s) => ({ key: `paperclipai/paperclip/${s.name}`, runtimeName: s.name, source: s.source })),
    },
  }, desired.map((name) => `paperclipai/paperclip/${name}`));
}

async function linked(dir: string, name: string): Promise<string> {
  return fs.realpath(path.join(dir, name));
}

test("the run skills directory of an agent lives in the instance, keyed by agent", () => {
  expect(runSkillsDir(HARUKI_NEF)).toBe(path.join(instance, "hermes-skills", HARUKI_NEF));
  expect(MICROVAC_SKILLS_DIR_ENV).toBe("MICROVAC_SKILLS_DIR");
});

test("Microvac skills are linked into the agent's run directory, not into the profile", async () => {
  const source = await companySkill(MON, "complain", "# Complain (MON)\n");

  await sync(HARUKI_MON, MON, [{ name: "complain", source }]);

  expect(await linked(runSkillsDir(HARUKI_MON), "complain")).toBe(await fs.realpath(source));
  await expect(fs.lstat(path.join(profile, "skills", "complain"))).rejects.toThrow();
});

test("one profile hired by two companies keeps both companies' skills side by side", async () => {
  const monSource = await companySkill(MON, "complain", "# Complain (MON)\n");
  const nefSource = await companySkill(NEF, "complain", "# Complain (NEF)\n");

  await sync(HARUKI_MON, MON, [{ name: "complain", source: monSource }]);
  await sync(HARUKI_NEF, NEF, [{ name: "complain", source: nefSource }]);

  expect(await linked(runSkillsDir(HARUKI_MON), "complain")).toBe(await fs.realpath(monSource));
  expect(await linked(runSkillsDir(HARUKI_NEF), "complain")).toBe(await fs.realpath(nefSource));
});

test("a skill the agent no longer wants leaves its run directory", async () => {
  const complain = await companySkill(MON, "complain", "# Complain\n");
  const review = await companySkill(MON, "review", "# Review\n");
  const both = [{ name: "complain", source: complain }, { name: "review", source: review }];

  await sync(HARUKI_MON, MON, both);
  await sync(HARUKI_MON, MON, both, ["review"]);

  await expect(fs.lstat(path.join(runSkillsDir(HARUKI_MON), "complain"))).rejects.toThrow();
  expect(await linked(runSkillsDir(HARUKI_MON), "review")).toBe(await fs.realpath(review));
});

test("links an older Microvac left in the profile are removed, the profile's own skills stay", async () => {
  const source = await companySkill(MON, "complain", "# Complain\n");
  const skills = path.join(profile, "skills");
  await fs.symlink(source, path.join(skills, "complain"));
  const own = path.join(skills, "research");
  await fs.mkdir(own);
  await fs.writeFile(path.join(own, "SKILL.md"), "# Mine\n", "utf8");
  const elsewhere = path.join(root, "my-skills", "notes");
  await fs.mkdir(elsewhere, { recursive: true });
  await fs.symlink(elsewhere, path.join(skills, "notes"));

  await sync(HARUKI_MON, MON, [{ name: "complain", source }]);

  await expect(fs.lstat(path.join(skills, "complain"))).rejects.toThrow();
  expect(await fs.readFile(path.join(own, "SKILL.md"), "utf8")).toBe("# Mine\n");
  expect(await fs.realpath(path.join(skills, "notes"))).toBe(await fs.realpath(elsewhere));
});

test("a profile reads the run directory only when its config names the variable", async () => {
  expect(await profileReadsRunSkillsDir(profile)).toBe(false);

  await fs.writeFile(path.join(profile, "config.yaml"), "skills:\n  external_dirs:\n    - ${MICROVAC_SKILLS_DIR}\n", "utf8");

  expect(await profileReadsRunSkillsDir(profile)).toBe(true);
});
