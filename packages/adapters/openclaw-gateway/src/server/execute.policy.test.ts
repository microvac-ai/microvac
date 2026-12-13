import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerMicrovacGlobalPoliciesPromptSource } from "@paperclipai/shared/microvac/global-policies";

const websocketState = vi.hoisted(() => ({
  messages: [] as string[],
}));

vi.mock("ws", async () => {
  const { EventEmitter } = await import("node:events");

  class FakeWebSocket extends EventEmitter {
    static readonly OPEN = 1;
    readonly readyState = FakeWebSocket.OPEN;

    constructor() {
      super();
      queueMicrotask(() => {
        this.emit("open");
        this.emit("message", JSON.stringify({
          type: "event",
          event: "connect.challenge",
          payload: { nonce: "test-nonce" },
        }));
      });
    }

    send(payload: string) {
      const request = JSON.parse(payload) as { id: string; method: string; params?: { message?: string } };
      if (request.method === "agent") websocketState.messages.push(request.params?.message ?? "");
      const responsePayload = request.method === "connect"
        ? { protocol: 3 }
        : { status: "ok", runId: "remote-run-1", summary: "done" };
      queueMicrotask(() => {
        this.emit("message", JSON.stringify({
          type: "res",
          id: request.id,
          ok: true,
          payload: responsePayload,
        }));
      });
    }

    close() {}
  }

  return { WebSocket: FakeWebSocket };
});

import { execute } from "./execute.js";

function createContext(resumedSession: boolean): AdapterExecutionContext {
  return {
    runId: "run-1",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "OpenClaw Agent",
      adapterType: "openclaw_gateway",
      adapterConfig: {},
    },
    runtime: {
      sessionId: resumedSession ? "existing-session" : null,
      sessionParams: resumedSession ? {} : null,
      sessionDisplayId: null,
      taskKey: null,
    },
    config: {
      url: "ws://127.0.0.1:18789",
      disableDeviceAuth: true,
      timeoutSec: 1,
    },
    context: {
      issueId: "issue-1",
      taskId: "issue-1",
      wakeReason: "interaction_resolved",
    },
    onLog: async () => {},
  };
}

describe("openclaw_gateway prompt assembly: Microvac global policies", () => {
  beforeEach(() => {
    websocketState.messages = [];
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each([false, true])(
    "prepends an enabled Microvac global policy before the agent's own instructions (resumed=%s)",
    async (resumedSession) => {
      const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [
        { instructions: "CI is watched by a script, never by you.", enabled: true },
        { instructions: "Disabled policy text must not appear.", enabled: false },
      ]);
      try {
        await execute(createContext(resumedSession));
        const message = websocketState.messages[0] ?? "";
        expect(message).toContain("CI is watched by a script, never by you.");
        expect(message).not.toContain("Disabled policy text must not appear.");
        expect(message.indexOf("CI is watched by a script")).toBe(0);
      } finally {
        unregister();
      }
    },
  );

  it("omits the block entirely when no policy source is registered", async () => {
    await execute(createContext(false));
    const message = websocketState.messages[0] ?? "";
    expect(message).not.toContain("CI is watched by a script");
  });
});
