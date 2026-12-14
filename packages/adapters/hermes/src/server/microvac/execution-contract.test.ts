import { expect, test } from "vitest";

import { buildPrompt } from "../execute.js";
import {
  HERMES_EXECUTION_CONTRACT,
  HERMES_FLEET_SKILL_RULES,
  HERMES_WORK_RULES,
  renderHermesWorkRules,
  renderWakeExecutionRules,
} from "./execution-contract.js";
import { FLEET_SKILL_NAMES } from "./fleet-skills.js";

test("states each valid final disposition and the external-wait paths", () => {
  for (const rule of ["`done`", "`blocked`", "`in_review`", "`in_progress`", "blockedByIssueIds",
    "deliberate_wait_without_target", "executionRunId", "monitor-pr", "github_pr_checks", "github_workflow_run",
    "http_content_match", "external_service", "ask_user_questions", "request_item_verdicts"]) {
    expect(HERMES_EXECUTION_CONTRACT).toContain(rule);
  }
});

test.each(["issue_disposition_repair", "issue_recovery_action_restored", "deliberate_wait_without_target"])(
  "adds the recovery rule only to recovery wakes (%s)", (reason) => {
    expect(renderWakeExecutionRules(reason)).toContain("`recovery:resolve`");
  },
);

test.each(["issue_assigned", "issue_commented", "", null, undefined])("adds no wake rule to ordinary wakes (%s)", (reason) => {
  expect(renderWakeExecutionRules(reason)).toBe("");
});

test("reminds a monitor wake that the monitor fired and was cleared", () => {
  expect(renderWakeExecutionRules("issue_monitor_due")).toContain("re-arm a monitor explicitly");
  expect(renderWakeExecutionRules("issue_monitor_due")).not.toContain("recovery:resolve");
});

test("forbids watching CI yourself and names the script monitors (MON-1568)", () => {
  expect(HERMES_EXECUTION_CONTRACT).toContain("never by you");
  expect(HERMES_EXECUTION_CONTRACT).not.toContain("set `pullRequestUrl`");
  expect(renderWakeExecutionRules("issue_monitor_due")).toContain("without reading CI yourself");
});

test("puts the wake-specific rule in the wake prompt, not the base contract", () => {
  const prompt = buildPrompt({
    agent: { id: "agent-1", name: "Hermes Engineer", companyId: "company-1" },
    runId: "run-1",
    config: {},
    context: {
      issueId: "issue-1",
      paperclipWake: {
        reason: "issue_monitor_due",
        issue: { id: "issue-1", identifier: "PAP-1", title: "Task", status: "in_progress" },
        comments: [], fallbackFetchNeeded: false,
      },
    },
  } as any, {});
  expect(prompt).toContain("## Wake-specific execution rules");
  expect(prompt).not.toContain("Paperclip execution contract:");
});

test("states the work rules that left the company-os shared instructions (MON-1486)", () => {
  for (const rule of ["child issue", "`parentId`", "Never reassign an `in_progress` issue", "`{model, reasoningEffort}`",
    "internal review", "never a question for a human", "One external outage = one blocker", "attached to the issue",
    "`git status --porcelain`", "Never `git switch`", "a test that failed before the fix passes after", "`CONSTRAINTS.md`",
    "3 to 5 independent questions", "`idempotencyKey`", "40,000 tokens", "`skill_manage`", "lasting preference"]) {
    expect(HERMES_WORK_RULES).toContain(rule);
  }
});

test("keeps company names out of the work rules: instructions name who takes an escalation", () => {
  for (const name of ["Antoine", "Rei", "Haruki", "Miki", "company-os"]) {
    expect(HERMES_WORK_RULES).not.toContain(name);
  }
});

test("names every fleet skill only when the adapter links them", () => {
  for (const skill of FLEET_SKILL_NAMES) expect(HERMES_FLEET_SKILL_RULES).toContain(`\`${skill}\``);
  expect(renderHermesWorkRules({ fleetSkills: true })).toContain(HERMES_FLEET_SKILL_RULES);
  expect(renderHermesWorkRules({ fleetSkills: false })).toBe(HERMES_WORK_RULES);
});
