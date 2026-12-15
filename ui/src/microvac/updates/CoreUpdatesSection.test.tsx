// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacUpdateStatus } from "@paperclipai/shared";
import { CoreUpdatesSection } from "./CoreUpdatesSection";

const mocks = vi.hoisted(() => ({
  api: {
    status: vi.fn(),
    check: vi.fn(),
    apply: vi.fn(),
    force: vi.fn(),
    cancel: vi.fn(),
    rollback: vi.fn(),
    restore: vi.fn(),
    updateSettings: vi.fn(),
  },
  access: { getCurrentBoardAccess: vi.fn() },
}));
vi.mock("./api", () => ({ microvacUpdatesApi: mocks.api }));
vi.mock("@/api/access", () => ({ accessApi: mocks.access }));
vi.mock("@/components/MarkdownBody", () => ({ MarkdownBody: ({ children }: { children: string }) => createElement("div", null, children) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement;

function baseStatus(overrides: Partial<MicrovacUpdateStatus> = {}): MicrovacUpdateStatus {
  return {
    installMode: "managed",
    currentVersion: "0.1.0-rc.20",
    channel: "beta",
    latestVersion: "0.1.0-rc.21",
    updateAvailable: true,
    checkedAt: "2026-12-03T10:00:00.000Z",
    checkError: null,
    releaseNotes: "Fixes the umask.",
    releaseUrl: "https://github.com/microvac-ai/microvac/releases/tag/microvac-v0.1.0-rc.21",
    previousVersion: "0.1.0-rc.19",
    restorableVersions: [],
    settings: { autoUpdate: false, window: "03:00", notifyPush: false },
    run: null,
    manualProcedure: null,
    ...overrides,
  };
}

async function flush() {
  for (let tick = 0; tick < 5; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client }, createElement(CoreUpdatesSection)));
  });
  await flush();
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((element) => element.textContent?.includes(label));
  if (!found) throw new Error(`No button ${label}: ${container.textContent}`);
  return found as HTMLButtonElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement("div"));
  mocks.access.getCurrentBoardAccess.mockResolvedValue({ isInstanceAdmin: true, source: "session" });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("CoreUpdatesSection", () => {
  it("renders nothing for a non-admin", async () => {
    mocks.access.getCurrentBoardAccess.mockResolvedValue({ isInstanceAdmin: false, source: "session" });
    await render();
    expect(container.textContent).toBe("");
    expect(mocks.api.status).not.toHaveBeenCalled();
  });

  it("offers the new version with its release notes and starts the update", async () => {
    mocks.api.status.mockResolvedValue(baseStatus());
    mocks.api.apply.mockResolvedValue(
      baseStatus({ run: { id: "r1", kind: "update", state: "running", trigger: "manual", fromVersion: "0.1.0-rc.20", targetVersion: "0.1.0-rc.21", startedAt: "", finishedAt: null, activeRuns: null, log: ["Installing"], error: null } }),
    );
    await render();
    expect(container.textContent).toContain("Version 0.1.0-rc.21 is available.");
    expect(container.textContent).toContain("Fixes the umask.");
    await act(async () => button("Update to 0.1.0-rc.21").click());
    await flush();
    expect(mocks.api.apply).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Update 0.1.0-rc.20 → 0.1.0-rc.21: In progress.");
    expect(container.textContent).toContain("Installing");
    expect(button("Check now").disabled).toBe(true);
    expect(container.textContent).not.toContain("Update to 0.1.0-rc.21");
  });

  it("tells an update made outside the UI apart, without the stale failure", async () => {
    mocks.api.status.mockResolvedValue(
      baseStatus({ updateAvailable: false, latestVersion: "0.1.0-rc.20", run: { id: "x1", kind: "update", state: "succeeded", trigger: "external", fromVersion: "0.1.0-rc.17", targetVersion: "0.1.0-rc.20", startedAt: "", finishedAt: "2026-12-03T00:00:00.000Z", activeRuns: null, log: [], error: null } }),
    );
    await render();
    expect(container.textContent).toContain("Update 0.1.0-rc.17 → 0.1.0-rc.20: Done, applied outside the UI.");
  });

  it("links the release page when GitHub gave no notes", async () => {
    mocks.api.status.mockResolvedValue(baseStatus({ releaseNotes: null }));
    await render();
    const link = Array.from(container.querySelectorAll("a")).find((element) => element.textContent?.includes("Release notes on GitHub"));
    expect(link?.getAttribute("href")).toBe("https://github.com/microvac-ai/microvac/releases/tag/microvac-v0.1.0-rc.21");
  });

  it("offers Force and Cancel when the drain times out", async () => {
    mocks.api.status.mockResolvedValue(
      baseStatus({ run: { id: "r1", kind: "update", state: "drain_timeout", trigger: "manual", fromVersion: "0.1.0", targetVersion: "0.2.0", startedAt: "", finishedAt: null, activeRuns: 2, log: [], error: null } }),
    );
    mocks.api.force.mockResolvedValue(baseStatus());
    await render();
    expect(container.textContent).toContain("Runs are still active (2 active runs).");
    expect(button("Cancel the update")).toBeTruthy();
    await act(async () => button("Force the update").click());
    await flush();
    expect(mocks.api.force).toHaveBeenCalledTimes(1);
  });

  it("shows the manual procedure on a source install", async () => {
    mocks.api.status.mockResolvedValue(baseStatus({ installMode: "source", channel: null, updateAvailable: false, manualProcedure: "Run `git pull`." }));
    await render();
    expect(container.textContent).toContain("cannot update itself");
    expect(container.textContent).toContain("Run `git pull`.");
    expect(container.textContent).not.toContain("Check now");
  });

  it("shows a load failure", async () => {
    mocks.api.status.mockRejectedValue(new Error("boom"));
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });
});
