import { Command } from "commander";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createIssueThreadInteractionSchema } from "@paperclipai/shared";
import { registerAgentCommands } from "../commands/client/agent.js";
import { registerCompanyCommands } from "../commands/client/company.js";
import { registerIssueCommands } from "../commands/client/issue.js";

// The Microvac agent skill ships with the Hermes adapter. Keep its CLI
// commands, flags, and JSON examples in step with the real CLI.
const SKILL_DIR = fileURLToPath(new URL("../../../packages/adapters/hermes/skills/microvac/", import.meta.url));
// Added by a parallel change; referenced by the skill as-is.
const PENDING_COMMANDS = new Set(["issue monitor-pr"]);
const UUID = "11111111-1111-4111-8111-111111111111";

function skillFiles(): Array<{ name: string; text: string }> {
  const files = ["SKILL.md", ...readdirSync(join(SKILL_DIR, "references")).map((f) => `references/${f}`)];
  return files.map((name) => ({ name, text: readFileSync(join(SKILL_DIR, name), "utf8") }));
}

function program(): Command {
  const root = new Command();
  registerAgentCommands(root);
  registerCompanyCommands(root);
  registerIssueCommands(root);
  return root;
}

function findCommand(root: Command, group: string, name: string): Command | undefined {
  return root.commands.find((c) => c.name() === group)?.commands.find((c) => c.name() === name);
}

describe("microvac agent skill", () => {
  it("keeps the core SKILL.md under 10 KB", () => {
    expect(readFileSync(join(SKILL_DIR, "SKILL.md")).byteLength).toBeLessThan(10 * 1024);
  });

  it("only uses CLI commands and flags that exist", () => {
    const root = program();
    const missing: string[] = [];
    for (const { name, text } of skillFiles()) {
      for (const match of text.matchAll(/microvac (agent|company|issue) ([a-z][a-z:-]*)([^`\n]*)/g)) {
        const [, group, command, rest] = match;
        const key = `${group} ${command}`;
        if (PENDING_COMMANDS.has(key)) continue;
        const found = findCommand(root, group!, command!);
        if (!found) {
          missing.push(`${name}: ${key}`);
          continue;
        }
        const flags = new Set(found.options.flatMap((o) => [o.long, o.short].filter(Boolean)));
        for (const flag of rest!.match(/--[a-z][a-z-]*/g) ?? []) {
          if (!flags.has(flag)) missing.push(`${name}: ${key} ${flag}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("does not teach curl", () => {
    for (const { name, text } of skillFiles()) {
      expect(text, name).not.toMatch(/curl\s+-/);
    }
  });

  it("has interaction examples the server accepts", () => {
    const examples: string[] = [];
    for (const { text } of skillFiles()) {
      for (const match of text.matchAll(/```json\n([\s\S]*?)```/g)) examples.push(match[1]!);
      for (const match of text.matchAll(/<<'JSON'\n([\s\S]*?)\nJSON\n/g)) examples.push(match[1]!);
    }
    expect(examples.length).toBeGreaterThanOrEqual(4);
    for (const example of examples) {
      const json = JSON.parse(example.replace(/<(issueId|revisionId|id)>/g, UUID));
      const result = createIssueThreadInteractionSchema.safeParse(json);
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    }
  });
});
