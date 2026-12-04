// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider, useToastActions, useToastState, useToastPosition } from "./ToastContext";

const TOAST_POSITION_STORAGE_KEY = "paperclip.toast-position";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("ToastContext", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("does not rerender action-only consumers when toast state changes", () => {
    const root = createRoot(container);
    let actionOnlyRenderCount = 0;
    let pushToastRef: ((input: { title: string }) => string | null) | null = null;
    let clearToastsRef: (() => void) | null = null;

    function ActionOnlyConsumer() {
      actionOnlyRenderCount += 1;
      const { pushToast, clearToasts } = useToastActions();
      pushToastRef = pushToast;
      clearToastsRef = clearToasts;
      return null;
    }

    function ToastCount() {
      const toasts = useToastState();
      return <div data-testid="toast-count">{String(toasts.length)}</div>;
    }

    act(() => {
      root.render(
        <ToastProvider>
          <ActionOnlyConsumer />
          <ToastCount />
        </ToastProvider>,
      );
    });

    expect(actionOnlyRenderCount).toBe(1);
    expect(container.querySelector('[data-testid="toast-count"]')?.textContent).toBe("0");

    act(() => {
      pushToastRef?.({ title: "Saved" });
    });

    expect(actionOnlyRenderCount).toBe(1);
    expect(container.querySelector('[data-testid="toast-count"]')?.textContent).toBe("1");

    act(() => {
      clearToastsRef?.();
    });

    expect(actionOnlyRenderCount).toBe(1);
    expect(container.querySelector('[data-testid="toast-count"]')?.textContent).toBe("0");

    act(() => {
      root.unmount();
    });
  });

  it("shows one toast when distinct events render the same text", () => {
    const root = createRoot(container);
    let pushToastRef: ((input: { title: string; body?: string; dedupeKey?: string }) => string | null) | null = null;

    function Consumer() {
      pushToastRef = useToastActions().pushToast;
      const toasts = useToastState();
      return <div data-testid="toast-count">{String(toasts.length)}</div>;
    }

    act(() => {
      root.render(<ToastProvider><Consumer /></ToastProvider>);
    });

    const results: Array<string | null> = [];
    act(() => {
      results.push(pushToastRef!({ title: "Ada run succeeded", dedupeKey: "run-status:one:succeeded" }));
      results.push(pushToastRef!({ title: "Ada run succeeded", dedupeKey: "run-status:two:succeeded" }));
      results.push(pushToastRef!({ title: "Ada run succeeded", body: "Trigger: comment", dedupeKey: "run-status:three:succeeded" }));
    });

    expect(results[1]).toBeNull();
    expect(results[2]).not.toBeNull();
    expect(container.querySelector('[data-testid="toast-count"]')?.textContent).toBe("2");

    act(() => {
      root.unmount();
    });
  });
});

describe("ToastContext toast position", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("defaults to left and persists an explicit choice", () => {
    const root = createRoot(container);
    let observedPosition: string | null = null;
    let setPositionRef: ((position: "left" | "right") => void) | null = null;

    function Probe() {
      const { position, setPosition } = useToastPosition();
      observedPosition = position;
      setPositionRef = setPosition;
      return null;
    }

    act(() => {
      root.render(<ToastProvider><Probe /></ToastProvider>);
    });

    expect(observedPosition).toBe("left");
    expect(window.localStorage.getItem(TOAST_POSITION_STORAGE_KEY)).toBeNull();

    act(() => {
      setPositionRef?.("right");
    });

    expect(observedPosition).toBe("right");
    expect(window.localStorage.getItem(TOAST_POSITION_STORAGE_KEY)).toBe("right");

    act(() => {
      root.unmount();
    });
  });

  it("restores a previously saved position on mount", () => {
    window.localStorage.setItem(TOAST_POSITION_STORAGE_KEY, "right");
    const root = createRoot(container);
    let observedPosition: string | null = null;

    function Probe() {
      observedPosition = useToastPosition().position;
      return null;
    }

    act(() => {
      root.render(<ToastProvider><Probe /></ToastProvider>);
    });

    expect(observedPosition).toBe("right");

    act(() => {
      root.unmount();
    });
  });
});
