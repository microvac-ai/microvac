import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createServerAdapter } from "../../index.js";

// ADR 0027: one Hermes profile hired by two companies (company-os ADR 0028).
// Each company materializes its runtime skills under
// <instance>/skills/<companyId>/..., so the profile's skill link points at the
// company that ran last.

const MON = "5926fff8-eaaa-4f53-99b0-dcc7323e0aa7";
const NEF = "10dd1bd5-01fa-4f83-a514-188c00e25e84";

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-shared-profile-"));
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

async function companySkill(companyId: string, body: string): Promise<string> {
  const source = path.join(home, "instance", "skills", companyId, "__versions__", "v1", "complain");
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, "SKILL.md"), body, "utf8");
  return source;
}

function sync(companyId: string, source: string) {
  return createServerAdapter().syncSkills?.({
    adapterType: "hermes_local",
    agentId: "11111111-1111-4111-8111-111111111111",
    companyId,
    config: {
      env: { HOME: home },
      microvacAgentSkill: false,
      paperclipRuntimeSkills: [{ key: "paperclipai/paperclip/complain", runtimeName: "complain", source, required: true }],
      paperclipSkillSync: { desiredSkills: ["paperclipai/paperclip/complain"] },
    },
  }, ["paperclipai/paperclip/complain"]);
}

const target = () => path.join(home, ".hermes", "skills", "complain");

test("a profile shared by two companies links the skill of the company that runs", async () => {
  const monSource = await companySkill(MON, "# Complain (MON)\n");
  const nefSource = await companySkill(NEF, "# Complain (NEF)\n");

  await sync(MON, monSource);
  expect(await fs.realpath(target())).toBe(await fs.realpath(monSource));

  await sync(NEF, nefSource);
  expect(await fs.realpath(target())).toBe(await fs.realpath(nefSource));

  await sync(MON, monSource);
  expect(await fs.realpath(target())).toBe(await fs.realpath(monSource));
});

test("a concurrent company relink between creation and verification is retried", async () => {
  const monSource = await companySkill(MON, "# MON\n");
  const nefSource = await companySkill(NEF, "# NEF\n");
  const symlink = fs.symlink.bind(fs);
  let interfered = false;
  const spy = vi.spyOn(fs, "symlink").mockImplementation(async (source, destination, type) => {
    await symlink(source, destination, type);
    if (!interfered && source === monSource && destination === target()) {
      interfered = true;
      await sync(NEF, nefSource);
    }
  });
  try {
    await expect(sync(MON, monSource)).resolves.toBeDefined();
    expect(interfered).toBe(true);
    expect(await fs.realpath(target())).toBe(await fs.realpath(monSource));
  } finally {
    spy.mockRestore();
  }
});

test("a competing link created before symlink retries after EEXIST", async () => {
  const monSource = await companySkill(MON, "# MON\n");
  const nefSource = await companySkill(NEF, "# NEF\n");
  const symlink = fs.symlink.bind(fs);
  let interfered = false;
  const spy = vi.spyOn(fs, "symlink").mockImplementation(async (source, destination, type) => {
    if (!interfered && source === monSource && destination === target()) {
      interfered = true;
      await symlink(nefSource, destination, type);
    }
    await symlink(source, destination, type);
  });
  try {
    await expect(sync(MON, monSource)).resolves.toBeDefined();
    expect(interfered).toBe(true);
    expect(await fs.realpath(target())).toBe(await fs.realpath(monSource));
  } finally {
    spy.mockRestore();
  }
});

test("a real directory remains an occupied conflict", async () => {
  const source = await companySkill(MON, "# MON\n");
  await fs.mkdir(target(), { recursive: true });
  await expect(sync(MON, source)).rejects.toThrow("occupied by another installation");
  expect((await fs.lstat(target())).isDirectory()).toBe(true);
});

test("a link into another instance's company skills stays a conflict", async () => {
  const nefSource = await companySkill(NEF, "# Complain (NEF)\n");
  const other = path.join(home, "other-instance", "skills", MON, "__versions__", "v1", "complain");
  await fs.mkdir(other, { recursive: true });
  await fs.writeFile(path.join(other, "SKILL.md"), "# Other instance\n", "utf8");
  await fs.mkdir(path.dirname(target()), { recursive: true });
  await fs.symlink(other, target());

  await expect(sync(NEF, nefSource)).rejects.toThrow("occupied by another installation");
});
