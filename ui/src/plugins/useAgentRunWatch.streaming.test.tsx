// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { LiveEvent } from "@paperclipai/shared";
import { __liveUpdatesTestUtils, type CompanyLiveEventHandler } from "@/context/LiveUpdatesProvider";
import { LiveTranscriptInterests } from "@/lib/live-transcript-interests";
import { useAgentRunWatchCore } from "./bridge";
import { heartbeatsApi } from "@/api/heartbeats";
import { issuesApi } from "@/api/issues";

vi.mock("@/api/issues", () => ({ issuesApi: { getCore: vi.fn().mockResolvedValue({ id: "issue-1", executionRunId: "run-1" }) } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForIssue: vi.fn().mockResolvedValue([{ id: "run-1", runtimeMode: "legacy", adapterType: "hermes", status: "running" }]), log: vi.fn().mockResolvedValue({ content: "", nextOffset: 0 }), events: vi.fn().mockResolvedValue([]), conversationEvents: vi.fn().mockResolvedValue([]) } }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getGeneral: vi.fn().mockResolvedValue({}) } }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("displays live output emitted by a legacy run", async () => {
  const listeners = new Set<CompanyLiveEventHandler>();
  const transcripts = new LiveTranscriptInterests();
  const sent: Array<{ type: string; revision?: number; runIds?: string[] }> = [];
  transcripts.open({ send: text => sent.push(JSON.parse(text)) });
  transcripts.receive({ type: "live.capabilities", version: 1, capabilities: ["run-interests"] });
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
    expect(sent.at(-1)?.runIds).toEqual(["run-1"]);
    await act(async () => { transcripts.receive({ type: "live.subscribed", version: 1, revision: sent.at(-1)?.revision }); });
    const logCalls = vi.mocked(heartbeatsApi.log).mock.calls.length;
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    vi.useRealTimers();
    expect(heartbeatsApi.log).toHaveBeenCalledTimes(logCalls);
    const event: LiveEvent = { id: 1, companyId: "company-1", type: "heartbeat.run.log", createdAt: "2026-01-01T00:00:00Z", payload: { runId: "run-1", stream: "stdout", seq: 1, chunk: "legacy live output" } };
    await act(async () => { for (const listener of listeners) listener(event); });
    expect(JSON.stringify(result?.events)).toContain("legacy live output");
    await act(async () => root.unmount());
    expect(sent.at(-1)?.runIds).toEqual([]);
    expect(listeners.size).toBe(0);
  } finally { await act(async () => root.unmount()); client.clear(); }
});

it("does not poll logs when the live connection is degraded", async () => {
  const transcripts = new LiveTranscriptInterests();
  const subscription = { companyId: "company-1", transcripts, subscribe() { return () => {}; } };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement("div"));
  const interval = vi.spyOn(window, "setInterval");
  function Probe() { useAgentRunWatchCore("issue-1", "company-1"); return null; }
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider value={subscription}><Probe /></__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider></QueryClientProvider>); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(heartbeatsApi.log).toHaveBeenCalled();
    expect(interval.mock.calls.filter(([, ms]) => ms === 30_000)).toHaveLength(0);
  } finally { interval.mockRestore(); await act(async () => root.unmount()); client.clear(); }
});

it("releases the live interest when issue access is lost", async () => {
  const listeners = new Set<CompanyLiveEventHandler>();
  const transcripts = new LiveTranscriptInterests();
  const sent: Array<{ revision?: number; runIds?: string[] }> = [];
  transcripts.open({ send: text => sent.push(JSON.parse(text)) });
  transcripts.receive({ type: "live.capabilities", version: 1, capabilities: ["run-interests"] });
  const subscription = { companyId: "company-1", transcripts, subscribe(fn: CompanyLiveEventHandler) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement("div"));
  let result: ReturnType<typeof useAgentRunWatchCore> | undefined;
  function Probe() { result = useAgentRunWatchCore("issue-1", "company-1"); return null; }
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider value={subscription}><Probe /></__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider></QueryClientProvider>); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(sent.at(-1)?.runIds).toEqual(["run-1"]);
    vi.mocked(issuesApi.getCore).mockRejectedValueOnce(new Error("Access denied"));
    await act(async () => { await client.invalidateQueries({ queryKey: ["issues"] }); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(result?.accessLost).toBe(true);
    expect(result?.events).toEqual([]);
    expect(sent.at(-1)?.runIds).toEqual([]);
  } finally { await act(async () => root.unmount()); client.clear(); }
});

it("moves the live interest when the active run changes", async () => {
  const listeners = new Set<CompanyLiveEventHandler>();
  const transcripts = new LiveTranscriptInterests();
  const sent: Array<{ revision?: number; runIds?: string[] }> = [];
  transcripts.open({ send: text => sent.push(JSON.parse(text)) });
  transcripts.receive({ type: "live.capabilities", version: 1, capabilities: ["run-interests"] });
  const subscription = { companyId: "company-1", transcripts, subscribe(fn: CompanyLiveEventHandler) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement("div"));
  function Probe() { useAgentRunWatchCore("issue-1", "company-1"); return null; }
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider value={subscription}><Probe /></__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider></QueryClientProvider>); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(sent.at(-1)?.runIds).toEqual(["run-1"]);
    vi.mocked(heartbeatsApi.liveRunsForIssue).mockResolvedValue([{ id: "run-2", runtimeMode: "legacy", adapterType: "hermes", status: "running" }] as Awaited<ReturnType<typeof heartbeatsApi.liveRunsForIssue>>);
    vi.mocked(issuesApi.getCore).mockResolvedValueOnce({ id: "issue-1", executionRunId: "run-2" } as Awaited<ReturnType<typeof issuesApi.getCore>>);
    await act(async () => { await client.invalidateQueries({ queryKey: ["issues"] }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(sent.at(-1)?.runIds).toEqual(["run-2"]);
    await act(async () => root.unmount());
    expect(sent.at(-1)?.runIds).toEqual([]);
  } finally { await act(async () => root.unmount()); client.clear(); }
});

it("receives native output over the same interest and releases it on close", async () => {
  vi.mocked(heartbeatsApi.liveRunsForIssue).mockResolvedValueOnce([{ id: "run-1", runtimeMode: "native", adapterType: "hermes", status: "running" }] as Awaited<ReturnType<typeof heartbeatsApi.liveRunsForIssue>>);
  const listeners = new Set<CompanyLiveEventHandler>();
  const transcripts = new LiveTranscriptInterests();
  const sent: Array<{ revision?: number; runIds?: string[] }> = [];
  transcripts.open({ send: text => sent.push(JSON.parse(text)) });
  transcripts.receive({ type: "live.capabilities", version: 1, capabilities: ["run-interests"] });
  const subscription = { companyId: "company-1", transcripts, subscribe(fn: CompanyLiveEventHandler) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement("div"));
  let result: ReturnType<typeof useAgentRunWatchCore> | undefined;
  function Probe() { result = useAgentRunWatchCore("issue-1", "company-1"); return null; }
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider value={subscription}><Probe /></__liveUpdatesTestUtils.LiveEventSubscriptionContext.Provider></QueryClientProvider>); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(sent.at(-1)?.runIds).toEqual(["run-1"]);
    await act(async () => { transcripts.receive({ type: "live.subscribed", version: 1, revision: sent.at(-1)?.revision }); });
    const payload = { id: 1, seq: 1, runId: "run-1", companyId: "company-1", agentId: "agent-1", eventType: "item.completed", stream: null, level: null, color: null, message: "native live output", payload: { prpEvent: { schema: "paperclip.prp.event.v1", schemaVersion: 1, sourceEventId: "event-1", sourceSeq: 1, sourceInstanceId: "runner-1", sourceKind: "runner", runId: "run-1", normalizedSessionId: "session-1", eventType: "item.completed", itemId: "message-1", emittedAt: "2026-01-01T00:00:00Z", payload: { kind: "agentMessage", channel: "progress", text: "native live output" } } }, createdAt: "2026-01-01T00:00:00Z" };
    await act(async () => { for (const listener of listeners) listener({ id: 1, companyId: "company-1", type: "heartbeat.run.event", createdAt: payload.createdAt, payload }); });
    expect(JSON.stringify(result?.events)).toContain("native live output");
    await act(async () => root.unmount());
    expect(sent.at(-1)?.runIds).toEqual([]);
    expect(listeners.size).toBe(0);
  } finally { await act(async () => root.unmount()); client.clear(); }
});
