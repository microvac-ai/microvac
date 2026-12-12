// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PriorityIcon } from "./PriorityIcon";

async function render(element: React.ReactElement) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(element));
  return {
    host,
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("lets the creator pick any of the four priority levels from the labelled control", async () => {
  const onChange = vi.fn();
  const { host, cleanup } = await render(<PriorityIcon priority="medium" showLabel onChange={onChange} />);
  try {
    const trigger = host.querySelector("button")!;
    expect(trigger.textContent).toContain("Medium");

    await act(async () => trigger.click());
    const options = [...document.body.querySelectorAll("[data-radix-popper-content-wrapper] button")];
    expect(options.map((option) => option.textContent)).toEqual(["Critical", "High", "Medium", "Low"]);

    await act(async () => (options[1] as HTMLButtonElement).click());
    expect(onChange).toHaveBeenCalledWith("high");
  } finally {
    await cleanup();
  }
});

it("renders a read-only label without a button when no change handler is given", async () => {
  const { host, cleanup } = await render(<PriorityIcon priority="critical" showLabel />);
  try {
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toContain("Critical");
  } finally {
    await cleanup();
  }
});
