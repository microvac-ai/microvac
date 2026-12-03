import { and, eq, ne } from "drizzle-orm";
import { agents, companies, type Db } from "@paperclipai/db";
import type { MicrovacConfigActor, MicrovacDaneelStatus } from "@paperclipai/shared";
import { conflict, notFound } from "../../errors.js";
import { agentInstructionsService, agentService, logActivity } from "../../services/index.js";
import { createAgentLifecycle } from "../../services/agent-lifecycle.js";
import { activePluginSettings } from "../settings/plugin-settings.js";
import type { ConfigService } from "../config/service.js";
import type { ActiveDaneel } from "./plugin.js";
import { DANEEL_CAPABILITIES, DANEEL_DISPLAY_NAME, DANEEL_SKILL } from "./skill.js";

/**
 * Daneel's setup in one company (ADR 0013): find or provision the agent,
 * resolve the code change assignee and the "Report to agent" target of the
 * Blocked page (a system setting, Daneel by default).
 */

export const BLOCKED_PLUGIN_NAME = "@microvac/plugin-blocked";
export const CONFERENCE_ROOM_KEY = "instance.experimental.enableConferenceRoomChat";

export interface AgentSummary {
  id: string;
  name: string;
  status: string;
}

/** The database side, replaced in tests. */
export interface DaneelAgents {
  companyExists(companyId: string): Promise<boolean>;
  /** A live (not terminated) agent of the company, by id. */
  byId(companyId: string, agentId: string): Promise<AgentSummary | null>;
  /** A live agent of the company, by id or exact name. */
  byReference(companyId: string, reference: string): Promise<AgentSummary | null>;
  /** Creates the agent with the Daneel skill as instructions. */
  hire(companyId: string, input: { adapterType: string; userId: string }): Promise<AgentSummary>;
  recordProvisioned(companyId: string, agent: AgentSummary, userId: string): Promise<void>;
}

/** The plugin settings the Blocked page reads its target from. */
export type BlockedTarget = () => string | null;

export function blockedPluginTarget(): string | null {
  const settings = activePluginSettings();
  const plugin = settings?.list().find((entry) => entry.name === BLOCKED_PLUGIN_NAME);
  if (!settings || !plugin) return null;
  const value = settings.runtimeConfig(plugin.id).reportToAgentId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export class DaneelService {
  constructor(
    private readonly deps: {
      daneel: () => ActiveDaneel | null;
      agents: DaneelAgents;
      config: () => ConfigService;
      blockedTarget?: BlockedTarget;
    },
  ) {}

  async status(companyId: string): Promise<MicrovacDaneelStatus> {
    const plugin = this.deps.daneel();
    const record = plugin ? await plugin.registry.get(companyId) : null;
    const agent = record ? await this.deps.agents.byId(companyId, record.agentId) : null;
    const reference = plugin?.config.codeChangeAssignee.trim() ?? "";
    const assignee = reference ? await this.deps.agents.byReference(companyId, reference) : null;
    const configured = (this.deps.blockedTarget ?? blockedPluginTarget)();
    return {
      enabled: plugin !== null,
      agent,
      codeChangeAssignee: assignee ? { id: assignee.id, name: assignee.name } : null,
      reportToAgentId: configured ?? agent?.id ?? null,
      reportToSource: configured ? "setting" : agent ? "daneel" : null,
    };
  }

  /**
   * Gives the company its Daneel, once. Asked by a human instance admin, so
   * the hire needs no other approval. Turns the Conference Room chat off,
   * through the journal: Daneel replaces it.
   */
  async provision(companyId: string, actor: MicrovacConfigActor & { type: "user" }, input: { adapterType?: string } = {}) {
    const plugin = this.deps.daneel();
    if (!plugin) throw conflict("The Daneel plugin is not running", { code: "daneel_plugin_missing" });
    if (!(await this.deps.agents.companyExists(companyId))) throw notFound("Company not found");
    const record = await plugin.registry.get(companyId);
    const existing = record ? await this.deps.agents.byId(companyId, record.agentId) : null;
    if (existing) return { status: await this.status(companyId), created: false };
    const adapterType = input.adapterType?.trim() || plugin.config.defaultAdapterType || "hermes_local";
    const agent = await this.deps.agents.hire(companyId, { adapterType, userId: actor.id });
    await plugin.registry.set(companyId, agent.id, actor.id);
    await this.deps.agents.recordProvisioned(companyId, agent, actor.id);
    await this.deps.config().set(CONFERENCE_ROOM_KEY, false, { actor, origin: "direct", confirmed: true });
    return { status: await this.status(companyId), created: true };
  }
}

const liveAgent = (companyId: string) => and(eq(agents.companyId, companyId), ne(agents.status, "terminated"));

export function databaseDaneelAgents(db: Db): DaneelAgents {
  const summary = { id: agents.id, name: agents.name, status: agents.status };
  return {
    async companyExists(companyId) {
      const [row] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId));
      return Boolean(row);
    },
    async byId(companyId, agentId) {
      const [row] = await db.select(summary).from(agents).where(and(liveAgent(companyId), eq(agents.id, agentId)));
      return row ?? null;
    },
    async byReference(companyId, reference) {
      const rows = await db.select(summary).from(agents).where(liveAgent(companyId));
      return rows.find((row) => row.id === reference) ?? rows.find((row) => row.name === reference) ?? null;
    },
    async hire(companyId, input) {
      const created = (await createAgentLifecycle(db).requestHire(
        companyId,
        {
          name: DANEEL_DISPLAY_NAME,
          role: "general",
          title: "Microvac configuration",
          capabilities: DANEEL_CAPABILITIES,
          adapterType: input.adapterType,
          adapterConfig: {},
          runtimeConfig: {},
          permissions: {},
          budgetMonthlyCents: 0,
          status: "idle",
          metadata: {},
          spentMonthlyCents: 0,
          lastHeartbeatAt: null,
        },
        { createdByUserId: input.userId },
      )) as { id: string; companyId: string; name: string; status: string; adapterConfig: unknown };
      const materialized = await agentInstructionsService(db).materializeManagedBundle(
        created,
        { "AGENTS.md": DANEEL_SKILL },
        { entryFile: "AGENTS.md", replaceExisting: false, clearLegacyPromptTemplate: true },
      );
      await agentService(db).update(created.id, { adapterConfig: materialized.adapterConfig });
      return { id: created.id, name: created.name, status: created.status };
    },
    async recordProvisioned(companyId, agent, userId) {
      await logActivity(db, {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "microvac.daneel.provisioned",
        entityType: "agent",
        entityId: agent.id,
        details: { name: agent.name },
      });
    },
  };
}
