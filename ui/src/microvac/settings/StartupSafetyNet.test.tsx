// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacStartupStatus } from "@paperclipai/shared";
import { StartupSafetyNet } from "./StartupSafetyNet";

const mocks = vi.hoisted(() => ({ startup: vi.fn(), decideStartup: vi.fn() }));
vi.mock("@/api/microvacConfig", () => ({ microvacConfigApi: { startup: mocks.startup, decideStartup: mocks.decideStartup } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function status(phase: NonNullable<MicrovacStartupStatus["change"]>["phase"], message: string | null = null): MicrovacStartupStatus {
  return {
    change: {
      id: "c1",
      phase,
      keys: ["startup.server.port"],
      changeNumbers: [4],
      requestedAt: "2026-12-03T08:00:00.000Z",
      deadline: phase === "waiting" ? new Date(Date.now() + 10 * 60_000).toISOString() : null,
      windowMinutes: 15,
      message,
    },
  };
}

let root: Root | undefined;
let container: HTMLElement;

function render() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(StartupSafetyNet))));
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("StartupSafetyNet", () => {
  it("asks to keep a change waiting in its window", async () => {
    mocks.startup.mockResolvedValue(status("waiting"));
    mocks.decideStartup.mockResolvedValue(status("kept"));
    render();
    await vi.waitFor(() => expect(container.textContent).toContain("Keep the change within 10 minutes"));
    const keep = [...container.querySelectorAll("button")].find((button) => button.textContent === "Keep the change");
    await act(async () => keep!.click());
    await vi.waitFor(() => expect(mocks.decideStartup).toHaveBeenCalledWith("keep"));
    await vi.waitFor(() => expect(container.textContent).toBe(""));
  });

  it("reports a restore and shows nothing without a change", async () => {
    mocks.startup.mockResolvedValue(status("restored", "Nobody kept the change within 15 minutes"));
    render();
    await vi.waitFor(() => expect(container.textContent).toContain("The previous config.json is back"));
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    act(() => root?.unmount());
    mocks.startup.mockResolvedValue({ change: null });
    render();
    await vi.waitFor(() => expect(mocks.startup).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe("");
  });
});
