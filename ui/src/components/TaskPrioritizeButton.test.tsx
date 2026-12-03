// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TaskPrioritizeButton } from "./TaskPrioritizeButton";

it("shows a Prioritize call to action for a non-critical task and toggles to critical on click", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onToggle = vi.fn();
  try {
    await act(async () =>
      root.render(<TaskPrioritizeButton priority="medium" onToggle={onToggle} />),
    );
    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("Prioritize");
    expect(button.getAttribute("aria-pressed")).toBe("false");

    await act(async () => button.click());
    expect(onToggle).toHaveBeenCalledWith("critical");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("shows the active state for a critical task and clicking clears priority back to medium", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onToggle = vi.fn();
  try {
    await act(async () =>
      root.render(<TaskPrioritizeButton priority="critical" onToggle={onToggle} />),
    );
    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("Prioritized");
    expect(button.getAttribute("aria-pressed")).toBe("true");

    await act(async () => button.click());
    expect(onToggle).toHaveBeenCalledWith("medium");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("disables the button while a priority change is pending", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<TaskPrioritizeButton priority="medium" pending onToggle={vi.fn()} />),
    );
    const button = host.querySelector("button")!;
    expect(button.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
