/**
 * Keyboard of the native Decisions page (desktop): 1–9 pick an option, Enter
 * sends, J/K move between cards, S opens Snooze, ? shows the help. The
 * answer forms are upstream's; the keys drive them through their DOM (the
 * options are `role="radio"`/`role="checkbox"` buttons, the send button is
 * the primary `data-slot="button"`), so no upstream component changes.
 */

export type DecisionShortcut =
  | { kind: "option"; index: number }
  | { kind: "send" }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "snooze" }
  | { kind: "help" }
  | { kind: "close-help" };

export interface ShortcutHelpEntry {
  keys: string[];
  /** Message key of the label, under `shortcut.`. */
  labelKey: string;
}

export const SHORTCUT_HELP: readonly ShortcutHelpEntry[] = Object.freeze([
  { keys: ["1", "…", "9"], labelKey: "shortcut.option" },
  { keys: ["Enter"], labelKey: "shortcut.send" },
  { keys: ["J"], labelKey: "shortcut.next" },
  { keys: ["K"], labelKey: "shortcut.previous" },
  { keys: ["S"], labelKey: "shortcut.snooze" },
  { keys: ["?"], labelKey: "shortcut.help" },
]);

interface KeyLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
}

const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "time", "month", "week"]);

/** Whether typing goes into this element: shortcuts stay off there. */
export function isTextEntryTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const element = target as HTMLElement;
  if (element.isContentEditable || element.closest("[contenteditable=''], [contenteditable='true']")) return true;
  const tag = element.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has(((element as HTMLInputElement).type || "text").toLowerCase());
  return element.getAttribute("role") === "textbox" || element.getAttribute("role") === "combobox";
}

/** The page action a key press asks for, or `null` when the key is not a shortcut here. */
export function decisionShortcut(event: KeyLike): DecisionShortcut | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return null;
  if (isTextEntryTarget(event.target)) return null;
  const key = event.key;
  if (key.length === 1 && key >= "1" && key <= "9") return { kind: "option", index: Number(key) - 1 };
  switch (key) {
    case "Enter": {
      // A focused button or link already acts on Enter by itself.
      const tag = (event.target as Element | null)?.tagName;
      if (tag === "BUTTON" || tag === "A") return null;
      return { kind: "send" };
    }
    case "j":
    case "J":
      return { kind: "next" };
    case "k":
    case "K":
      return { kind: "previous" };
    case "s":
    case "S":
      return { kind: "snooze" };
    case "?":
      return { kind: "help" };
    case "Escape":
      return { kind: "close-help" };
    default:
      return null;
  }
}

/** True on a device whose main pointer is touch: no physical keyboard to hint at. */
export function isTouchDevice(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

const OPTION_SELECTOR = "[role='radio'], [role='checkbox'], input[type='radio'], input[type='checkbox']";
const BUTTON_SELECTOR = "button[data-slot='button']";
/** Attribute the page sets on upstream controls to show their key hint. */
export const KBD_HINT_ATTRIBUTE = "data-microvac-kbd";

function enabled(element: Element): boolean {
  return !(element as HTMLButtonElement).disabled && element.getAttribute("aria-disabled") !== "true";
}

/** The pickable options of an answer form, in reading order. */
export function answerOptions(container: ParentNode): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(OPTION_SELECTOR)].filter(enabled);
}

/**
 * The button that sends the answer: the last primary (`default` variant)
 * button of the form. Confirmations without options send with their accept
 * button, which is that same primary button.
 */
export function sendButton(container: ParentNode): HTMLElement | null {
  const primaries = [...container.querySelectorAll<HTMLElement>(`${BUTTON_SELECTOR}[data-variant='default']`)];
  return primaries.length > 0 ? primaries[primaries.length - 1]! : null;
}

/**
 * Marks the options (1–9) and the send button (↵) with their key, so the
 * page's CSS shows the hint on the upstream controls. Only attributes that
 * differ are written, so a caller observing mutations does not loop.
 */
export function markKeyHints(container: ParentNode, show: boolean): void {
  const wanted = new Map<HTMLElement, string>();
  if (show) {
    answerOptions(container).slice(0, 9).forEach((option, index) => wanted.set(option, String(index + 1)));
    const send = sendButton(container);
    if (send && !wanted.has(send)) wanted.set(send, "↵");
  }
  for (const element of container.querySelectorAll<HTMLElement>(`[${KBD_HINT_ATTRIBUTE}]`)) {
    if (!wanted.has(element)) element.removeAttribute(KBD_HINT_ATTRIBUTE);
  }
  for (const [element, hint] of wanted) {
    if (element.getAttribute(KBD_HINT_ATTRIBUTE) !== hint) element.setAttribute(KBD_HINT_ATTRIBUTE, hint);
  }
}
