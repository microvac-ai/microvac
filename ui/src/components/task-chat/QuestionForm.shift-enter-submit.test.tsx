// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuestionForm } from "./QuestionForm";
vi.mock("./TaskChatRichInput", () => ({ TaskChatRichInput: () => <textarea /> }));
vi.mock("@/components/MarkdownBody", () => ({ MarkdownBody: ({ children }: { children: string }) => <div>{children}</div> }));

function dispatchEnter(target: Element, init: KeyboardEventInit) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }));
}

it("Shift+Enter presses the enabled primary button when focus sits elsewhere on the card (MON-1226)", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host), submit = vi.fn();
  try {
    await act(async () => root.render(<QuestionForm id="shortcut-question" questionSet={{ schema: "paperclip.question_set.v1", submitLabel: "Confirm value", questions: [
      { id: "saved", prompt: "Pick one", answerMode: "single_select", required: true, options: [
        { id: "yes", label: "Yes" }, { id: "later", label: "Not yet" },
      ] },
    ] }} onSubmit={submit} />));
    const option = host.querySelector<HTMLButtonElement>('[id="shortcut-question-saved-yes"]');
    expect(option).not.toBeNull();
    await act(async () => option!.click());
    expect(submit).not.toHaveBeenCalled();
    const page = host.querySelector(".tc-question-page");
    expect(page).not.toBeNull();
    await act(async () => dispatchEnter(page!, { shiftKey: true }));
    expect(submit).toHaveBeenCalledExactlyOnceWith({ schema: "paperclip.question_response.v1", answers: { saved: { selectedOptionIds: ["yes"] } } });
  } finally { await act(async () => root.unmount()); host.remove(); localStorage.clear(); }
});

it("Shift+Enter does not press the button while required answers are still missing", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host), submit = vi.fn();
  try {
    await act(async () => root.render(<QuestionForm id="unanswered-question" questionSet={{ schema: "paperclip.question_set.v1", questions: [
      { id: "saved", prompt: "Pick one", answerMode: "single_select", required: true, options: [
        { id: "yes", label: "Yes" }, { id: "later", label: "Not yet" },
      ] },
    ] }} onSubmit={submit} />));
    const page = host.querySelector(".tc-question-page");
    expect(page).not.toBeNull();
    await act(async () => dispatchEnter(page!, { shiftKey: true }));
    expect(submit).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); localStorage.clear(); }
});

it("Shift+Enter inside the text editor still inserts a newline instead of submitting", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host), submit = vi.fn();
  try {
    await act(async () => root.render(<QuestionForm id="shortcut-text-question" questionSet={{ schema: "paperclip.question_set.v1", questions: [
      { id: "notes", prompt: "Add notes", answerMode: "text", required: false },
    ] }} onSubmit={submit} />));
    const textarea = host.querySelector("textarea");
    expect(textarea).not.toBeNull();
    await act(async () => dispatchEnter(textarea!, { shiftKey: true }));
    expect(submit).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); localStorage.clear(); }
});
