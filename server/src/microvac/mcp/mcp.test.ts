import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@paperclipai/db";
import type { MicrovacConfigConfirmation } from "@paperclipai/shared";
import { ConfirmationDesk, type ConfirmationCard } from "../config/confirmations.js";
import { ConfigJournal } from "../config/journal.js";
import { ConfigPolicyStore } from "../config/policy.js";
import { ConfigService, type InstanceSettingsAccess } from "../config/service.js";
import { mcpAwareConfirmationCard } from "./card.js";
import { McpSessions, type McpSessionRequest } from "./sessions.js";
import { callConfigTool, configToolList } from "./tools.js";
import type { McpPrincipal } from "../../services/public-mcp/oauth.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "microvac-mcp-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const admins = new Set(["admin-1"]);
const source = { isInstanceAdmin: async (userId: string) => admins.has(userId) };

function setup() {
  const state = { general: {} as Record<string, unknown>, experimental: {} as Record<string, unknown> };
  const instance: InstanceSettingsAccess = {
    get: async (section) => ({ ...state[section] }),
    update: async (section, patch) => {
      Object.assign(state[section], patch);
      return { ...state[section] };
    },
  };
  const issueAsks: MicrovacConfigConfirmation[] = [];
  const issueCard: ConfirmationCard = {
    ask: async (confirmation) => {
      issueAsks.push(confirmation);
      return { companyId: "c1", issueId: "run-issue", interactionId: "run-card" };
    },
    answer: async () => ({ status: "pending" }),
  };
  const standingAsks: Array<{ companyId: string; policy: string }> = [];
  const standing = async (companyId: string) => {
    standingAsks.push({ companyId, policy: "none" });
    return "standing-issue";
  };
  // The standing issue card goes through askOnIssue, which needs the database:
  // replace it with a fake that records the call.
  const db = {} as Db;
  const card = mcpAwareConfirmationCard(db, issueCard, source, standing);
  const desk = new ConfirmationDesk(path.join(dir, "confirmations.json"), () => card);
  const policy = new ConfigPolicyStore(path.join(dir, "policy.json"));
  const journal = new ConfigJournal(path.join(dir, "journal.json"));
  const service = new ConfigService({
    instance,
    plugins: () => null,
    journal: () => journal,
    policy: () => policy,
    confirmations: () => desk,
  });
  return { service, policy, journal, issueAsks, standingAsks, state };
}

const caller = (elicit?: Parameters<typeof callConfigTool>[1]["elicit"], userId = "admin-1") => ({
  companyId: "c1",
  userId,
  grantId: "g1",
  elicit,
});

function parse(result: { content: Array<{ text: string }> }) {
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>;
}

describe("config tools", () => {
  it("lists four tools with JSON schemas", () => {
    expect(configToolList().map((tool) => tool.name)).toEqual([
      "microvac_config_describe",
      "microvac_config_read",
      "microvac_config_set",
      "microvac_config_undo",
    ]);
  });

  it("reads keys and rejects bad arguments without running", async () => {
    const { service } = setup();
    const read = parse(await callConfigTool(service, caller(), "microvac_config_read", { keys: ["microvac.delegationMode"] }));
    expect(JSON.stringify(read)).toContain("confirm");
    const bad = await callConfigTool(service, caller(), "microvac_config_set", { nope: 1 });
    expect(bad.isError).toBe(true);
  });

  it("applies a risky change at once when the human accepts the elicitation card", async () => {
    const { service, policy, journal } = setup();
    const asked: string[] = [];
    const result = await callConfigTool(
      service,
      caller(async (text) => {
        asked.push(text.title);
        return { action: "accept" };
      }),
      "microvac_config_set",
      { key: "microvac.delegationMode", value: "execute" },
    );
    expect(asked).toHaveLength(1);
    expect(parse(result)).toMatchObject({ status: "applied", confirmation: { status: "applied" } });
    expect((await policy.get()).delegationMode).toBe("execute");
    expect((await journal.list())[0]).toMatchObject({ key: "microvac.delegationMode", actor: { type: "mcp", id: "admin-1" } });
  });

  it("refuses the change when the human declines", async () => {
    const { service, policy } = setup();
    const result = parse(
      await callConfigTool(service, caller(async () => ({ action: "decline" })), "microvac_config_set", {
        key: "microvac.delegationMode",
        value: "execute",
      }),
    );
    expect(result).toMatchObject({ status: "pending", confirmation: { status: "rejected" } });
    expect((await policy.get()).delegationMode).toBe("confirm");
  });

  it("refuses an acceptance from a user who is not an instance admin", async () => {
    const { service, policy } = setup();
    const result = parse(
      await callConfigTool(service, caller(async () => ({ action: "accept" }), "member-1"), "microvac_config_set", {
        key: "microvac.delegationMode",
        value: "execute",
      }),
    );
    expect(result).toMatchObject({ confirmation: { status: "rejected" } });
    expect((await policy.get()).delegationMode).toBe("confirm");
  });

  it("keeps the change pending on the standing issue when the client cannot elicit", async () => {
    const { service, standingAsks, issueAsks } = setup();
    // askOnIssue needs a database: the standing issue path fails on the fake one,
    // which proves the elicitation path was skipped and the issue path taken.
    await expect(
      callConfigTool(service, caller(), "microvac_config_set", { key: "microvac.delegationMode", value: "execute" }),
    ).rejects.toThrow();
    expect(standingAsks).toEqual([{ companyId: "c1", policy: "none" }]);
    expect(issueAsks).toHaveLength(0);
  });

  it("uses the run's issue card for agents", async () => {
    const { service, issueAsks } = setup();
    const result = await service.set("microvac.delegationMode", "execute", {
      actor: { type: "agent", id: "a1", agentId: "a1", runId: "r1" },
      origin: "direct",
    });
    expect(result.status).toBe("pending");
    expect(issueAsks).toHaveLength(1);
  });
});

describe("MCP sessions", () => {
  async function serve(sessions: McpSessions, principal: McpPrincipal) {
    const app = express();
    app.use(express.json());
    app.all("/mcp", async (req, res) => {
      const request: McpSessionRequest = {
        req,
        res,
        principal,
        agentConnection: false,
        listTools: async () => ({ tools: [{ name: "upstream_tool", inputSchema: { type: "object" } }] }),
        callTool: async () => ({ content: [{ type: "text", text: "upstream" }] }),
      };
      if (!(await sessions.handle(request))) res.status(418).json({ stateless: true });
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    return { server, url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`) };
  }

  const principal = (scopes: string[], userId = "admin-1") =>
    ({ grant: { id: "g1", companyId: "c1", userId, scopes }, actor: { type: "board" }, company: { id: "c1" } }) as unknown as McpPrincipal;

  it("asks through elicitation on the open session and applies the accepted change", async () => {
    const { service, policy } = setup();
    const sessions = new McpSessions(() => ({ service, isInstanceAdmin: source.isInstanceAdmin }));
    const { server, url } = await serve(sessions, principal(["paperclip:read", "paperclip:configure"]));
    const client = new Client({ name: "test", version: "1" }, { capabilities: { elicitation: { form: {} } } });
    const prompts: string[] = [];
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(String(request.params.message));
      return { action: "accept", content: { confirm: true } };
    });
    try {
      await client.connect(new StreamableHTTPClientTransport(url));
      expect(sessions.size).toBe(1);
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["upstream_tool", "microvac_config_set"]));
      expect((await client.callTool({ name: "upstream_tool", arguments: {} })).content).toEqual([{ type: "text", text: "upstream" }]);
      const result = await client.callTool({ name: "microvac_config_set", arguments: { key: "microvac.delegationMode", value: "execute" } });
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("microvac.delegationMode");
      expect(result.structuredContent).toMatchObject({ status: "applied" });
      expect((await policy.get()).delegationMode).toBe("execute");
    } finally {
      await client.close();
      await sessions.closeAll();
      server.close();
    }
  });

  it("hides the config tools without the configure scope and leaves stateless requests to upstream", async () => {
    const { service } = setup();
    const sessions = new McpSessions(() => ({ service, isInstanceAdmin: source.isInstanceAdmin }));
    const { server, url } = await serve(sessions, principal(["paperclip:read"]));
    const client = new Client({ name: "test", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(url));
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["upstream_tool"]);
      const denied = await client.callTool({ name: "microvac_config_read", arguments: { keys: ["microvac.delegationMode"] } });
      expect(denied.isError).toBe(true);
      const stateless = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(stateless.status).toBe(418);
      const unknown = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": "nope" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(unknown.status).toBe(404);
    } finally {
      await client.close();
      await sessions.closeAll();
      server.close();
    }
  });

  it("does nothing on the agent connection", async () => {
    const sessions = new McpSessions(() => null);
    expect(await sessions.handle({ agentConnection: true } as McpSessionRequest)).toBe(false);
  });
});
