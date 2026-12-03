// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { answerOptions, decisionShortcut, KBD_HINT_ATTRIBUTE, markKeyHints, sendButton } from "../src/keyboard.js";

describe("decisions-native keyboard", () => {
  it("maps 1–9, Enter, J/K, S, ? and Escape", () => {
    expect(decisionShortcut({ key: "3" })).toEqual({ kind: "option", index: 2 });
    expect(decisionShortcut({ key: "Enter" })).toEqual({ kind: "send" });
    expect(decisionShortcut({ key: "J" })).toEqual({ kind: "next" });
    expect(decisionShortcut({ key: "k" })).toEqual({ kind: "previous" });
    expect(decisionShortcut({ key: "s" })).toEqual({ kind: "snooze" });
    expect(decisionShortcut({ key: "?" })).toEqual({ kind: "help" });
    expect(decisionShortcut({ key: "Escape" })).toEqual({ kind: "close-help" });
    expect(decisionShortcut({ key: "0" })).toBeNull();
  });

  it("stays off with modifiers, in text fields, and leaves Enter to a focused button", () => {
    expect(decisionShortcut({ key: "j", ctrlKey: true })).toBeNull();
    expect(decisionShortcut({ key: "j", target: document.createElement("textarea") })).toBeNull();
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    expect(decisionShortcut({ key: "1", target: editor })).toBeNull();
    expect(decisionShortcut({ key: "Enter", target: document.createElement("button") })).toBeNull();
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    expect(decisionShortcut({ key: "j", target: checkbox })).toEqual({ kind: "next" });
  });

  it("finds the enabled options and the last primary button, and marks their hints", () => {
    const form = document.createElement("div");
    form.innerHTML = `
      <button role="radio">A</button>
      <button role="radio" disabled>B</button>
      <button role="checkbox">C</button>
      <button data-slot="button" data-variant="outline">Skip</button>
      <button data-slot="button" data-variant="default">Send</button>`;
    expect(answerOptions(form).map((option) => option.textContent)).toEqual(["A", "C"]);
    expect(sendButton(form)?.textContent).toBe("Send");
    markKeyHints(form, true);
    const hints = [...form.querySelectorAll(`[${KBD_HINT_ATTRIBUTE}]`)].map((element) => [element.textContent, element.getAttribute(KBD_HINT_ATTRIBUTE)]);
    expect(hints).toEqual([
      ["A", "1"],
      ["C", "2"],
      ["Send", "↵"],
    ]);
    markKeyHints(form, false);
    expect(form.querySelectorAll(`[${KBD_HINT_ATTRIBUTE}]`)).toHaveLength(0);
  });
});
