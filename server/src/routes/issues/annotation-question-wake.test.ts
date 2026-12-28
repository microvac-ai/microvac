import { describe, expect, it } from "vitest";
import { annotationQuestionWakeAgent } from "./annotation-question-wake.js";

type Input = Parameters<typeof annotationQuestionWakeAgent>[0];
const base: Input = {
  issue: { status: "in_progress", assigneeAgentId: "assignee", conversationAgentId: null, conversationUserId: null },
  actor: { actorType: "user", actorId: "person" },
  reaction: "question",
  present: true,
  result: { firstAdd: true, questionWakeAgentId: "author" },
};

describe("annotationQuestionWakeAgent", () => {
  it("wakes the agent that the reaction names, else the assignee", () => {
    expect(annotationQuestionWakeAgent(base)).toBe("author");
    expect(annotationQuestionWakeAgent({ ...base, result: { firstAdd: true, questionWakeAgentId: null } })).toBe("assignee");
  });

  it("wakes the agent of a chat for its owner only", () => {
    const issue = { ...base.issue, conversationAgentId: "author", conversationUserId: "person" };
    expect(annotationQuestionWakeAgent({ ...base, issue })).toBe("author");
    expect(annotationQuestionWakeAgent({ ...base, issue: { ...issue, conversationUserId: "other" } })).toBeNull();
  });

  it.each<[string, Partial<Input>]>([
    ["the reaction is removed", { present: false }],
    ["the reaction is not a question", { reaction: "done" }],
    ["the reaction was already there", { result: { firstAdd: false, questionWakeAgentId: "author" } }],
    ["the service suppressed the wake", { result: { ...base.result, questionWakeSuppressed: true } }],
    ["an agent reacts", { actor: { actorType: "agent", actorId: "agent" } }],
    ["the task is done", { issue: { ...base.issue, status: "done" } }],
    ["the task is cancelled", { issue: { ...base.issue, status: "cancelled" } }],
    ["no agent is known", { issue: { ...base.issue, assigneeAgentId: null }, result: { firstAdd: true } }],
  ])("wakes nobody when %s", (_case, change) => {
    expect(annotationQuestionWakeAgent({ ...base, ...change })).toBeNull();
  });
});
