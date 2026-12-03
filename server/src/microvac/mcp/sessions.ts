import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ElicitResultSchema,
  isInitializeRequest,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { logger } from "../../middleware/logger.js";
import type { McpPrincipal } from "../../services/public-mcp/oauth.js";
import type { ConfigService } from "../config/service.js";
import type { ElicitationText, ElicitedAnswer } from "./card.js";
import { callConfigTool, CONFIG_TOOL_SCOPE, configToolList, isConfigTool } from "./tools.js";

/**
 * Stateful MCP sessions on the personal endpoint (`/mcp`, ADR 0014). An
 * `initialize` request opens a session bound to its OAuth connection; later
 * requests carry `Mcp-Session-Id`. A session keeps one MCP server and one
 * streaming transport, so a tool call can send an elicitation request on its
 * response stream and receive the answer in a later request. Requests
 * without a session keep upstream's stateless handling.
 */

/** The request the upstream endpoint hands over, after authentication. */
export interface McpSessionRequest {
  req: Request;
  res: Response;
  principal: McpPrincipal;
  /** True on the agent (runner) endpoint, which keeps upstream's handling. */
  agentConnection: boolean;
  /** Upstream's tools for this request's principal. */
  listTools: () => Promise<{ tools: unknown[] }>;
  /** Runs an upstream tool for this request's principal. */
  callTool: (request: z.infer<typeof CallToolRequestSchema>) => Promise<unknown>;
}

/** What the sessions need from the config routes. */
export interface McpConfigBackend {
  service: ConfigService;
  isInstanceAdmin(userId: string): Promise<boolean>;
}

export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const MAX_SESSIONS = 100;
/** How long the server waits for the human to answer an elicitation card. */
export const ELICITATION_TIMEOUT_MS = 10 * 60 * 1000;

interface Session {
  id: string | null;
  grantId: string;
  server: Server;
  transport: StreamableHTTPServerTransport;
  current: McpSessionRequest;
  lastSeen: number;
}

const ELICITATION_SCHEMA = {
  type: "object" as const,
  properties: {
    confirm: { type: "boolean" as const, title: "Apply this change", default: false },
  },
  required: ["confirm"],
};

export class McpSessions {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly backend: () => McpConfigBackend | null,
    private readonly now: () => number = Date.now,
    private readonly elicitationTimeoutMs = ELICITATION_TIMEOUT_MS,
  ) {}

  get size(): number {
    return this.sessions.size;
  }

  /** Serves `request` when it belongs to a session or opens one; false leaves it to upstream. */
  async handle(request: McpSessionRequest): Promise<boolean> {
    if (request.agentConnection || !this.backend()) return false;
    this.sweep();
    const header = request.req.headers["mcp-session-id"];
    const sessionId = typeof header === "string" && header ? header : null;
    if (sessionId) {
      const session = this.sessions.get(sessionId);
      if (!session || session.grantId !== request.principal.grant.id) {
        request.res.status(404).json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } });
        return true;
      }
      session.current = request;
      session.lastSeen = this.now();
      await session.transport.handleRequest(request.req, request.res, request.req.body);
      return true;
    }
    if (request.req.method !== "POST" || !isInitializeRequest(request.req.body)) return false;
    const session = this.open(request);
    await session.server.connect(session.transport);
    await session.transport.handleRequest(request.req, request.res, request.req.body);
    return true;
  }

  /** Closes every session. */
  async closeAll(): Promise<void> {
    const all = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(all.map((session) => this.close(session)));
  }

  private open(request: McpSessionRequest): Session {
    const server = new Server({ name: "paperclip", version: "0.1.0" }, { capabilities: { tools: {} } });
    const session: Session = {
      id: null,
      grantId: request.principal.grant.id,
      server,
      transport: new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          session.id = id;
          this.evictForRoom();
          this.sessions.set(id, session);
        },
      }),
      current: request,
      lastSeen: this.now(),
    };
    session.transport.onclose = () => {
      if (session.id && this.sessions.get(session.id) === session) this.sessions.delete(session.id);
    };
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const upstream = await session.current.listTools();
      const config = (await this.configAllowed(session.current.principal)) ? configToolList() : [];
      return { tools: [...upstream.tools, ...config] } as never;
    });
    server.setRequestHandler(CallToolRequestSchema, async (call, extra) => {
      if (!isConfigTool(call.params.name)) return (await session.current.callTool(call)) as never;
      const backend = this.backend();
      const principal = session.current.principal;
      if (!backend || !(await this.configAllowed(principal))) {
        const message = `Microvac configuration tools need an instance admin and the ${CONFIG_TOOL_SCOPE} permission. Reconnect and approve it.`;
        return { isError: true, content: [{ type: "text", text: message }] };
      }
      // An empty elicitation capability means form mode (MCP 2025-11-25).
      const elicitation = server.getClientCapabilities()?.elicitation;
      const canElicit = Boolean(elicitation && (elicitation.form || !elicitation.url));
      const elicit = canElicit
        ? async (text: ElicitationText): Promise<ElicitedAnswer> => {
            const result = await extra.sendRequest(
              {
                method: "elicitation/create",
                params: {
                  mode: "form",
                  message: `${text.title}\n\n${text.prompt}\n\n${text.detailsMarkdown}`,
                  requestedSchema: ELICITATION_SCHEMA,
                },
              },
              ElicitResultSchema,
              { timeout: this.elicitationTimeoutMs },
            );
            if (result.action !== "accept") return { action: result.action };
            return { action: result.content?.confirm === true ? "accept" : "decline" };
          }
        : undefined;
      return (await callConfigTool(
        backend.service,
        { companyId: principal.grant.companyId, userId: principal.grant.userId, grantId: principal.grant.id, elicit },
        call.params.name,
        call.params.arguments ?? {},
      )) as never;
    });
    return session;
  }

  private async configAllowed(principal: McpPrincipal): Promise<boolean> {
    const backend = this.backend();
    if (!backend || !principal.grant.scopes.includes(CONFIG_TOOL_SCOPE)) return false;
    if (principal.actor.type !== "board" || !principal.grant.userId) return false;
    return backend.isInstanceAdmin(principal.grant.userId);
  }

  private sweep(): void {
    const limit = this.now() - SESSION_IDLE_MS;
    for (const [id, session] of this.sessions) {
      if (session.lastSeen > limit) continue;
      this.sessions.delete(id);
      void this.close(session);
    }
  }

  private evictForRoom(): void {
    while (this.sessions.size >= MAX_SESSIONS) {
      let oldest: [string, Session] | null = null;
      for (const entry of this.sessions) if (!oldest || entry[1].lastSeen < oldest[1].lastSeen) oldest = entry;
      if (!oldest) return;
      this.sessions.delete(oldest[0]);
      void this.close(oldest[1]);
    }
  }

  private async close(session: Session): Promise<void> {
    try {
      await session.transport.close();
      await session.server.close();
    } catch (error) {
      logger.debug({ err: error }, "MCP session close failed");
    }
  }
}
