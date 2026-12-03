// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider } from "@/context/ToastContext";
import { ToastPositionSettings } from "./ToastPositionSettings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TOAST_POSITION_STORAGE_KEY = "paperclip.toast-position";

describe("ToastPositionSettings", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("marks Left as pressed by default and switches to Right on click, persisting the choice", () => {
    const root = createRoot(container);
    act(() => {
      root.render(<ToastProvider><ToastPositionSettings /></ToastProvider>);
    });

    const buttons = Array.from(container.querySelectorAll("button"));
    const leftButton = buttons.find((button) => button.textContent === "Left")!;
    const rightButton = buttons.find((button) => button.textContent === "Right")!;

    expect(leftButton.getAttribute("aria-pressed")).toBe("true");
    expect(rightButton.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      rightButton.click();
    });

    expect(rightButton.getAttribute("aria-pressed")).toBe("true");
    expect(leftButton.getAttribute("aria-pressed")).toBe("false");
    expect(window.localStorage.getItem(TOAST_POSITION_STORAGE_KEY)).toBe("right");

    act(() => {
      root.unmount();
    });
  });
});
