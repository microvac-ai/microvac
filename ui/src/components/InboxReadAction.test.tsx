// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { InboxReadAction } from "./InboxReadAction";

it("exposes compact, named actions and preserves click and pending behavior", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const click = vi.fn();
  try {
    await act(async () => root.render(<InboxReadAction label="Mark done as read" onClick={click} disabled={false} testId="done" />));
    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("Mark done as read");
    expect(button.getAttribute("title")).toBe("Mark done as read");
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    await act(async () => button.click());
    expect(click).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<InboxReadAction label="Mark done as read" onClick={click} disabled={true} testId="done" />));
    await act(async () => button.click());
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
