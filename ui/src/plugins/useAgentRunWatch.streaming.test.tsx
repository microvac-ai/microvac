// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { LiveEvent } from "@paperclipai/shared";
import { __liveUpdatesTestUtils, type CompanyLiveEventHandler } from "@/context/LiveUpdatesProvider";
import { LiveTranscriptInterests } from "@/lib/live-transcript-interests";
import { useAgentRunWatchCore } from "./bridge";

vi.mock("@/api/issues", () => ({ issuesApi: { getCore: vi.fn().mockResolvedValue({ id: "issue-1", executionRunId: "run-1" }) } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { events: vi.fn().mockResolvedValue([]), conversationEvents: vi.fn().mockResolvedValue([]) } }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("displays live output emitted by a legacy run", async () => {
  const listeners = new Set<CompanyLiveEventHandler>();
  const transcripts = new LiveTranscriptInterests();
  const subscription = { companyId: "company-1", transcripts, subscribe(fn: CompanyLiveEventHandler) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement("div"));
  let result: ReturnType<typeof useAgentRunWatchCore> | undefined;
  function Probe() { result = useAgentRunWatchCore("issue-1", "company-1"); return null; }
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider value={subscription}><Probe /></__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider></QueryClientProvider>); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(result?.runId).toBe("run-1");
    expect(listeners.size).toBeGreaterThan(0);
    const event: LiveEvent = { id: 1, companyId: "company-1", type: "heartbeat.run.log", createdAt: "2026-01-01T00:00:00Z", payload: { runId: "run-1", stream: "stdout", seq: 1, chunk: "legacy live output" } };
    await act(async () => { for (const listener of listeners) listener(event); });
    expect(JSON.stringify(result?.events)).toContain("legacy live output");
  } finally { await act(async () => root.unmount()); client.clear(); }
});
