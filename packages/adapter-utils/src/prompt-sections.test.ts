import { describe, expect, it } from "vitest";
import { selectPaperclipPromptSections as selectSections, withoutCopiedIssueDescription } from "./server-utils.js";
import { createPromptContextFixture } from "./test-fixtures/prompt-context.js";

describe("task and event section ownership", () => {
  it("preserves resumed wake data without reintroducing generic procedures", () => {
    const context = createPromptContextFixture();
    for (const includeExecutionContract of [undefined, false, true]) {
      const sections = selectSections(context, { resumedSession: true, includeExecutionContract });
      expect(sections.taskContextNote).toBe(context.paperclipTaskMarkdownAssignmentCompact);
      expect(sections.wakePrompt).toContain('"id":"comment-second"');
      expect(sections.wakePrompt).not.toContain("Execution contract:");
    }
  });

  it("preserves user repetition and distinct same-body comments under their source owners", () => {
    const context = createPromptContextFixture();
    const { taskContextNote, wakePrompt } = selectSections(context);
    expect(taskContextNote).toContain(context.paperclipTaskMarkdownAssignment);
    expect(taskContextNote).toContain(context.paperclipWake.issue.description);
    expect(taskContextNote).not.toContain("comment-first");
    expect(wakePrompt).not.toContain(context.paperclipWake.issue.description);
    expect(wakePrompt).not.toContain('"objective":');
    expect(wakePrompt).toContain('"objectiveSource":{"kind":"description","id":"issue-1"');
    for (const message of context.executionContinuation.messages) {
      expect(wakePrompt).toContain(`"id":"${message.id}"`);
      expect(wakePrompt).toContain(message.body);
    }
    expect(wakePrompt.indexOf('"id":"comment-first"')).toBeLessThan(wakePrompt.indexOf('"id":"comment-second"'));
    expect(wakePrompt.indexOf('"id":"comment-second"')).toBeLessThan(wakePrompt.indexOf('"id":"comment-scope"'));
    expect(wakePrompt).toContain('"sourceTrust":"human"');
    expect(wakePrompt).toContain("Untrusted continuation evidence");
    expect(wakePrompt).toContain("receipt-1");
    expect(wakePrompt).toContain("Do not repeat completed actions");
  });

  it("reselects full bootstrap and history when the attempt becomes fresh", () => {
    const context = createPromptContextFixture();
    const resumed = selectSections(context, { resumedSession: true });
    expect(resumed.taskContextNote).toBe(context.paperclipTaskMarkdownAssignmentCompact);
    expect(resumed.wakePrompt).not.toContain('"id":"comment-first"');
    const fresh = selectSections(context, { resumedSession: false });
    expect(fresh.taskContextNote).toContain(context.paperclipTaskCommunicationGuidance);
    expect(fresh.taskContextNote).toContain(context.paperclipTaskMarkdownAssignment);
    expect(fresh.wakePrompt).toContain('"id":"comment-first"');
    expect(context.executionContinuation.messages).toHaveLength(3);
  });

  it("retains old input fields and the wake description when no assignment was provided", () => {
    const context = createPromptContextFixture();
    expect(selectSections({ paperclipTaskMarkdown: "Legacy assignment" }).taskContextNote).toBe("Legacy assignment");
    const sections = selectSections({ paperclipWake: context.paperclipWake });
    expect(sections.taskContextNote).toBe("");
    expect(sections.wakePrompt).toContain(context.paperclipWake.issue.description);
  });

  it("references wake-shown handoff bodies instead of repeating them in a fresh session", () => {
    const context = createPromptContextFixture();
    const [first, , scope] = context.executionContinuation.messages;
    const entry = (message: typeof scope, body = message.body) => ({ id: message.id, kind: "message", author: "user",
      authorAgentId: null, createdAt: message.createdAt, sourceTrust: message.sourceTrust, body, truncated: false });
    const handoff = `## Fresh session handoff\n${JSON.stringify({ schema: "paperclip.native-session-handoff.v1",
      issueId: "issue-1", generation: null, truncated: false, omittedEntriesAtLeast: 0,
      entries: [entry(scope), entry(first, "An older body the wake does not show.")] })}`;
    const withHandoff = { ...context, paperclipFreshSessionHandoffMarkdown: handoff };
    const fresh = selectSections(withHandoff);
    expect(fresh.wakePrompt.split(scope.body)).toHaveLength(2);
    expect(fresh.taskContextNote).not.toContain(scope.body);
    expect(fresh.taskContextNote).toContain(`"id":"${scope.id}"`);
    expect(fresh.taskContextNote).toContain('"bodyShownInContinuation":true');
    expect(fresh.taskContextNote).toContain("An older body the wake does not show.");
    expect(selectSections(withHandoff, { resumedSession: true }).taskContextNote).not.toContain("Fresh session handoff");
    const noContinuation = selectSections({ ...withHandoff, paperclipWake: { ...context.paperclipWake, executionContinuation: undefined } });
    expect(noContinuation.taskContextNote).toContain(handoff);
  });

  it("shows the continuation summary once and points to the description instead of its copy", () => {
    const context = createPromptContextFixture();
    const description = "Ship the release ledger with every approved entry. ".repeat(6).trim();
    const completedWork = `# Continuation Summary\n\n## Objective\n\n${description}\n\n## Acceptance Criteria\n\n- Ledger exported.`;
    const executionContinuation = { ...context.executionContinuation, completedWork };
    const handoff = `## Fresh session handoff\n${JSON.stringify({ schema: "paperclip.native-session-handoff.v1",
      issueId: "issue-1", generation: null, truncated: false, omittedEntriesAtLeast: 0,
      entries: [{ id: "doc-1", kind: "document", key: "continuation-summary", body: completedWork, truncated: false }] })}`;
    const { taskContextNote, wakePrompt } = selectSections({ ...context, executionContinuation,
      paperclipFreshSessionHandoffMarkdown: handoff,
      paperclipTaskMarkdownAssignment: `## Owned assignment\n\n${description}`,
      paperclipWake: { ...context.paperclipWake, issue: { ...context.paperclipWake.issue, description }, executionContinuation } });
    expect(taskContextNote).toContain('"bodyShownAsCompletedWork":true');
    expect(taskContextNote).not.toContain("Ledger exported.");
    expect(wakePrompt).toContain("Ledger exported.");
    expect(wakePrompt).toContain("Copied from the issue description");
    expect(`${taskContextNote}\n${wakePrompt}`.split(description)).toHaveLength(2);
  });

  it("keeps a continuation objective that is not a verbatim copy of the description", () => {
    const description = "x".repeat(300);
    const edited = `# S\n\n## Objective\n\n${"y".repeat(300)}\n\n## Acceptance Criteria\n\n- a`;
    expect(withoutCopiedIssueDescription(edited, description)).toBe(edited);
    const short = "## Objective\n\nshort\n\n## Acceptance Criteria\n";
    expect(withoutCopiedIssueDescription(`\n${short}`, "short")).toBe(`\n${short}`);
    expect(withoutCopiedIssueDescription(null, description)).toBeNull();
    const truncatedCopy = `# S\n\n## Objective\n\n${description.slice(0, 250)}\n[truncated]\n\n## Acceptance Criteria\n\n- a`;
    expect(withoutCopiedIssueDescription(truncatedCopy, description)).toContain("Copied from the issue description");
  });
});
