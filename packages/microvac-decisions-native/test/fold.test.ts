// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FOLD_ATTRIBUTE, FOLD_CSS, FOLD_TOGGLE_ATTRIBUTE, foldLongQuestions } from "../src/fold.js";
import { installTextLayout } from "./layout.js";

const LONG = "Post 1 — ".concat("Une longue publication LinkedIn déjà approuvée. ".repeat(20));

let restoreLayout: () => void;
let card: HTMLElement;

beforeEach(() => {
  restoreLayout = installTextLayout();
  card = document.body.appendChild(document.createElement("article"));
});

afterEach(() => {
  restoreLayout();
  document.body.innerHTML = "";
});

/** The compact upstream form: the ask, the agent's prompt under it, the panel, then the buttons. */
function form(prompt: string, panel = "") {
  card.innerHTML = `
    <div role="heading" data-decision-prompt>Publier 2 posts LinkedIn déjà approuvés</div>
    <div data-decision-note>${prompt}</div>
    ${panel}
    <div data-testid="confirmation-actions"><button data-slot="button" data-variant="default">Oui, publie comme décrit</button></div>`;
}

const note = () => card.querySelector<HTMLElement>("[data-decision-note]")!;
const toggleOf = (element: Element) => element.nextElementSibling as HTMLButtonElement | null;

describe("folding a long question", () => {
  it("folds a question longer than four lines and puts Show more right under it, before the answer controls", () => {
    form(LONG);
    foldLongQuestions(card);
    expect(note().getAttribute(FOLD_ATTRIBUTE)).toBe("overflow");
    const toggle = toggleOf(note());
    expect(toggle?.hasAttribute(FOLD_TOGGLE_ATTRIBUTE)).toBe(true);
    expect(toggle?.textContent).toBe("Show more");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.nextElementSibling?.getAttribute("data-testid")).toBe("confirmation-actions");
  });

  it("clamps the folded question to four lines in the page CSS", () => {
    expect(FOLD_CSS).toMatch(/\[data-microvac-fold="folded"\][^{]*\{[^}]*max-height:\s*4lh/);
    expect(FOLD_CSS).toMatch(/\[data-microvac-fold="overflow"\][^{]*\{[^}]*max-height:\s*4lh/);
  });

  it("shows the whole question on Show more and folds it again on Show less", () => {
    form(LONG);
    foldLongQuestions(card);
    toggleOf(note())!.click();
    expect(note().getAttribute(FOLD_ATTRIBUTE)).toBe("expanded");
    expect(toggleOf(note())?.textContent).toBe("Show less");
    expect(toggleOf(note())?.getAttribute("aria-expanded")).toBe("true");
    foldLongQuestions(card);
    expect(note().getAttribute(FOLD_ATTRIBUTE)).toBe("expanded");
    toggleOf(note())!.click();
    expect(note().getAttribute(FOLD_ATTRIBUTE)).toBe("overflow");
    expect(toggleOf(note())?.textContent).toBe("Show more");
  });

  it("adds no toggle to a short question", () => {
    form("Les deux posts sont prêts.");
    foldLongQuestions(card);
    expect(note().getAttribute(FOLD_ATTRIBUTE)).toBe("folded");
    expect(card.querySelector(`[${FOLD_TOGGLE_ATTRIBUTE}]`)).toBeNull();
  });

  it("is idempotent: running again adds no second toggle", () => {
    form(LONG);
    foldLongQuestions(card);
    const before = card.innerHTML;
    foldLongQuestions(card);
    expect(card.innerHTML).toBe(before);
    expect(card.querySelectorAll(`[${FOLD_TOGGLE_ATTRIBUTE}]`)).toHaveLength(1);
  });

  it("folds a long details panel, but never a panel holding answer options", () => {
    form("Court.", `<div data-needs-you-panel id="details">${LONG}</div>`);
    foldLongQuestions(card);
    expect(card.querySelector("#details")?.getAttribute(FOLD_ATTRIBUTE)).toBe("overflow");

    form("Court.", `<div data-needs-you-panel id="options"><p>${LONG}</p><button role="radio">Oui</button></div>`);
    foldLongQuestions(card);
    expect(card.querySelector("#options")?.hasAttribute(FOLD_ATTRIBUTE)).toBe(false);
  });

  it("drops a toggle whose question is gone", () => {
    form(LONG);
    foldLongQuestions(card);
    note().remove();
    foldLongQuestions(card);
    expect(card.querySelector(`[${FOLD_TOGGLE_ATTRIBUTE}]`)).toBeNull();
  });
});
