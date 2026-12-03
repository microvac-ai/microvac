import type { Context } from "@deepseek-ai/cordis";
import { McpSessions, type McpConfigBackend, type McpSessionRequest } from "./sessions.js";

/**
 * Hook point through which upstream's personal MCP endpoint hands a request
 * to Microvac's stateful sessions (ADR 0014). The value tells whether the
 * request was served; upstream serves it statelessly otherwise.
 */
declare module "../kernel/hooks.js" {
  interface HookPoints {
    "public-mcp/session": {
      value: boolean;
      context: McpSessionRequest;
    };
  }
}

let backend: McpConfigBackend | null = null;

/** Called by the config routes: the service the MCP config tools use. */
export function attachMcpConfigBackend(next: McpConfigBackend): void {
  backend = next;
}

export function mcpConfigBackend(): McpConfigBackend | null {
  return backend;
}

/** Kernel plugin owning the MCP sessions. */
export function mcpSessionsPlugin(sessions: McpSessions = new McpSessions(mcpConfigBackend)) {
  return {
    name: "microvac/mcp-sessions",
    inject: ["hooks"],
    apply(ctx: Context) {
      ctx.effect(() => () => void sessions.closeAll(), "microvac/mcp-sessions");
      ctx.hooks.register("public-mcp/session", async (handled, request) => handled || (await sessions.handle(request)));
    },
  };
}
