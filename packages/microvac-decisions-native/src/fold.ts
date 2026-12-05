/**
 * Folding of a long question on the answer-first card (`docs/microvac/decisions.md`,
 * "answer controls visible without scrolling on a 400 px phone"). The answer
 * forms are upstream's: their compact layout marks the ask
 * (`data-decision-prompt`), the agent's prompt under it (`data-decision-note`)
 * and the context panel (`data-needs-you-panel`). Each one longer than four
 * lines is clamped, with a "Show more" toggle right under it, so the answer
 * controls follow at once. Only attributes and toggles of our own are written,
 * and only when they differ, so a caller observing mutations does not loop.
 */
import { useEffect, type RefObject } from "react";
import { t } from "./i18n.js";

/** `folded` (clamped, fits), `overflow` (clamped, longer: faded, with a toggle) or `expanded`. */
export const FOLD_ATTRIBUTE = "data-microvac-fold";
/** Marks the "Show more" / "Show less" button the fold adds under a question. */
export const FOLD_TOGGLE_ATTRIBUTE = "data-microvac-fold-toggle";

const QUESTION_SELECTOR = "[data-decision-prompt], [data-decision-note], [data-needs-you-panel]";
/** A panel holding answer controls is the form itself: never folded. */
const CONTROL_SELECTOR = "input, textarea, select, [role='radio'], [role='checkbox'], [role='radiogroup'], [role='textbox']";
const TOGGLE_CLASS = "block text-xs text-muted-foreground underline-offset-2 hover:underline";
const STYLE_ID = "microvac-decisions-fold";

export const FOLD_CSS = `
[${FOLD_ATTRIBUTE}="folded"], [${FOLD_ATTRIBUTE}="overflow"] { max-height: 4lh; overflow: hidden; }
[data-needs-you-panel][${FOLD_ATTRIBUTE}="folded"], [data-needs-you-panel][${FOLD_ATTRIBUTE}="overflow"] { max-height: calc(4lh + 1.5rem); }
[${FOLD_ATTRIBUTE}="overflow"] { mask-image: linear-gradient(to bottom, #000 55%, transparent); }
`;

type FoldState = "folded" | "overflow" | "expanded";

function questions(container: ParentNode): HTMLElement[] {
  const found = [...container.querySelectorAll<HTMLElement>(QUESTION_SELECTOR)];
  return found.filter((element) => {
    if (element.matches("[data-needs-you-panel]") && element.querySelector(CONTROL_SELECTOR)) return false;
    // A question inside another one folds with it.
    return !found.some((other) => other !== element && other.contains(element));
  });
}

function setAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function setText(element: Element, text: string) {
  if (element.textContent !== text) element.textContent = text;
}

function isToggle(element: Element | null): element is HTMLButtonElement {
  return Boolean(element?.hasAttribute(FOLD_TOGGLE_ATTRIBUTE));
}

function onToggle(event: Event) {
  const toggle = event.currentTarget as HTMLButtonElement;
  const question = toggle.previousElementSibling;
  if (!question?.hasAttribute(FOLD_ATTRIBUTE)) return;
  const expanded = question.getAttribute(FOLD_ATTRIBUTE) === "expanded";
  question.setAttribute(FOLD_ATTRIBUTE, expanded ? "overflow" : "expanded");
  syncToggle(toggle, !expanded);
}

function syncToggle(toggle: HTMLButtonElement, expanded: boolean) {
  setText(toggle, expanded ? t("fold.less") : t("fold.more"));
  setAttribute(toggle, "aria-expanded", String(expanded));
}

function createToggle(document: Document): HTMLButtonElement {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = TOGGLE_CLASS;
  toggle.setAttribute(FOLD_TOGGLE_ATTRIBUTE, "");
  toggle.addEventListener("click", onToggle);
  return toggle;
}

/** Folds every long question in `container` and keeps its toggle right under it; idempotent. */
export function foldLongQuestions(container: ParentNode): void {
  const kept = new Set<Element>();
  for (const question of questions(container)) {
    let state = question.getAttribute(FOLD_ATTRIBUTE) as FoldState | null;
    if (state !== "folded" && state !== "overflow" && state !== "expanded") {
      state = "folded";
      question.setAttribute(FOLD_ATTRIBUTE, state);
    }
    // Measured while clamped: an expanded question was long when it was folded.
    if (state !== "expanded") {
      state = question.scrollHeight > question.clientHeight + 1 ? "overflow" : "folded";
      setAttribute(question, FOLD_ATTRIBUTE, state);
    }
    if (state === "folded") continue;
    const next = question.nextElementSibling;
    let toggle: HTMLButtonElement;
    if (isToggle(next)) {
      toggle = next;
    } else {
      toggle = createToggle(question.ownerDocument);
      question.after(toggle);
    }
    syncToggle(toggle, state === "expanded");
    kept.add(toggle);
  }
  for (const toggle of container.querySelectorAll(`[${FOLD_TOGGLE_ATTRIBUTE}]`)) {
    if (!kept.has(toggle)) toggle.remove();
  }
}

function ensureFoldStyle(document: Document) {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = FOLD_CSS;
  document.head.appendChild(style);
}

/** Keeps the long questions under `ref` folded while `active`, as the upstream form renders and resizes. */
export function useQuestionFold(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const root = ref.current;
    if (!root || !active) return;
    ensureFoldStyle(root.ownerDocument);
    const fold = () => foldLongQuestions(root);
    fold();
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(fold);
    mutations?.observe(root, { childList: true, subtree: true, characterData: true });
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fold);
    resizes?.observe(root);
    return () => {
      mutations?.disconnect();
      resizes?.disconnect();
    };
  }, [ref, active]);
}
