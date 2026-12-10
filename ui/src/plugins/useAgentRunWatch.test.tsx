// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockIssuesApi = vi.hoisted(() => ({ getCore: vi.fn() }));
vi.mock("@/api/issues", () => ({ issuesApi: mockIssuesApi }));
const mockLiveRuns = vi.hoisted(() => vi.fn());
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForIssue: mockLiveRuns } }));
vi.mock("@/components/transcript/useLiveRunTranscripts", () => ({ useLiveRunTranscripts: () => ({ transcriptByRun: new Map(), errorsByRun: new Map(), hydratedRunIds: new Set() }) }));

const mockUseNativeRunTranscripts = vi.hoisted(() => vi.fn());
vi.mock("@/components/transcript/useNativeRunTranscripts", () => ({
  useNativeRunTranscripts: mockUseNativeRunTranscripts,
}));

vi.mock("@/lib/query-client", () => ({ shouldRetryRequest: () => false, retryDelayFor: () => 0 }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import { PluginBridgeContext, useAgentRunWatch, type PluginBridgeContextValue } from "./bridge";

const bridge: PluginBridgeContextValue = {
  pluginId: "agent-live-watch",
  hostContext: {
    companyId: "company-1",
    companyPrefix: null,
    projectId: null,
    entityId: null,
    entityType: null,
    userId: null,
    renderEnvironment: null,
  },
};

type Snapshot = ReturnType<typeof useAgentRunWatch>;

function emptyTranscriptResult() {
  return {
    transcriptByRun: new Map(),
    errorsByRun: new Map(),
    hydratedRunIds: new Set<string>(),
    terminalHydratedRunIds: new Set<string>(),
    isInitialHydrating: false,
    retry: vi.fn(),
  };
}

describe("useAgentRunWatch", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;
  let snapshots: Snapshot[];

  function Consumer({ issueId, enabled }: { issueId: string | null; enabled?: boolean }) {
    const result = useAgentRunWatch(issueId, { enabled });
    snapshots.push(result);
    return null;
  }

  function render(issueId: string | null, enabled?: boolean) {
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <PluginBridgeContext.Provider value={bridge}>
            <Consumer issueId={issueId} enabled={enabled} />
          </PluginBridgeContext.Provider>
        </QueryClientProvider>,
      );
    });
  }

  const last = () => snapshots[snapshots.length - 1]!;
  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    snapshots = [];
    mockIssuesApi.getCore.mockReset();
    mockLiveRuns.mockReset().mockResolvedValue([{ id: "run-1", runtimeMode: "native", adapterType: "hermes" }]);
    mockUseNativeRunTranscripts.mockReset();
    mockUseNativeRunTranscripts.mockReturnValue(emptyTranscriptResult());
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("subscribes to the live transcript channel once the issue has an active run (criterion 2)", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", status: "running", executionRunId: "run-1" });
    const transcript = emptyTranscriptResult();
    transcript.transcriptByRun.set("run-1", [{ kind: "message", text: "hello" }]);
    transcript.hydratedRunIds.add("run-1");
    mockUseNativeRunTranscripts.mockReturnValue(transcript);

    render("issue-1");
    await settle();

    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith(
      [{ id: "run-1", status: "running", runtimeMode: "native" }],
      expect.objectContaining({ enabled: true, companyId: "company-1" }),
    );
    expect(last().running).toBe(true);
    expect(last().runId).toBe("run-1");
    expect(last().connected).toBe(true);
    expect(last().hydrated).toBe(true);
    expect(last().events).toEqual([{ kind: "message", text: "hello" }]);
  });

  it("does not subscribe when the issue has no active execution run", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-2", status: "todo", executionRunId: null });

    render("issue-2");
    await settle();

    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith([], expect.objectContaining({ enabled: false }));
    expect(last().running).toBe(false);
    expect(last().connected).toBe(false);
    expect(last().events).toEqual([]);
  });

  it("unsubscribes cleanly when the panel disables watching (criterion 4 — panel close)", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", status: "running", executionRunId: "run-1" });

    render("issue-1", true);
    await settle();
    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith(
      expect.any(Array),
      expect.objectContaining({ enabled: true }),
    );

    render("issue-1", false);
    await settle();
    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith(
      expect.any(Array),
      expect.objectContaining({ enabled: false }),
    );
    expect(last().connected).toBe(false);
  });

  it("reports access loss and closes the stream when the issue query fails (criterion 3)", async () => {
    mockIssuesApi.getCore.mockRejectedValue(new Error("not found"));

    render("issue-1");
    await settle();

    expect(last().accessLost).toBe(true);
    expect(last().issueFound).toBe(false);
    expect(last().connected).toBe(false);
    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith([], expect.objectContaining({ enabled: false }));
  });

  it("closes an existing stream when issue access is revoked", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", executionRunId: "run-1" });
    render("issue-1");
    await settle();
    expect(last().connected).toBe(true);
    mockIssuesApi.getCore.mockRejectedValue(new Error("access revoked"));
    await act(async () => { await client.invalidateQueries({ queryKey: ["issues"] }); });
    await settle();
    expect(last().accessLost).toBe(true);
    expect(last().connected).toBe(false);
    expect(last().events).toEqual([]);
    expect(mockUseNativeRunTranscripts).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ enabled: false }));
  });

  it("loads fresh metadata when the execution run changes", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", executionRunId: "run-1" });
    render("issue-1");
    await settle();
    expect(last().connected).toBe(true);
    mockLiveRuns.mockResolvedValue([{ id: "run-2", runtimeMode: "native", adapterType: "hermes" }]);
    await act(async () => { client.setQueryData(["issues", "detail", "issue-1"], { id: "issue-1", executionRunId: "run-2" }); });
    await settle();
    expect(last().runId).toBe("run-2");
    expect(last().connected).toBe(true);
  });

  it("reports a run metadata failure rather than claiming the stream is connected", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", executionRunId: "run-1" });
    mockLiveRuns.mockRejectedValue(new Error("run metadata unavailable"));
    render("issue-1");
    await settle();
    expect(last().connected).toBe(false);
    expect(last().error).toBe("run metadata unavailable");
  });

  it("never installs a polling interval to detect access loss or run completion (criterion 5)", async () => {
    mockIssuesApi.getCore.mockResolvedValue({ id: "issue-1", status: "running", executionRunId: "run-1" });
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    render("issue-1");
    await settle();

    const issueQueryIntervalCalls = setIntervalSpy.mock.calls.length;
    render("issue-1");
    await settle();

    // react-query's own internal timers aside, the hook itself must not add a
    // refetchInterval: calling render() twice with identical input (no state
    // change) should never grow the number of active intervals.
    expect(setIntervalSpy.mock.calls.length).toBeLessThanOrEqual(issueQueryIntervalCalls);
    expect(mockIssuesApi.getCore).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
  });
});
