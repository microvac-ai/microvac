import { eq, inArray } from "drizzle-orm";
import { agents, companies, type Db } from "@paperclipai/db";
import type { MicrovacHermesAdapterAffectedAgent } from "@paperclipai/shared";

/** Adapter types the Hermes Cordis plugin provides (packages/adapters/hermes/src/cordis.ts). */
export const HERMES_ADAPTER_TYPES = ["hermes_local", "hermes_gateway"] as const;

/**
 * Agents across every company on the instance configured for one of
 * `HERMES_ADAPTER_TYPES`: switching the plugin off makes their next run fail
 * cleanly (`getServerAdapter` falls back to the generic `process` adapter,
 * which rejects a config without `command`) instead of using Hermes.
 */
export async function findHermesAdapterAffectedAgents(db: Db): Promise<MicrovacHermesAdapterAffectedAgent[]> {
  const rows = await db
    .select({
      id: agents.id,
      name: agents.name,
      companyId: agents.companyId,
      companyName: companies.name,
      adapterType: agents.adapterType,
    })
    .from(agents)
    .innerJoin(companies, eq(agents.companyId, companies.id))
    .where(inArray(agents.adapterType, [...HERMES_ADAPTER_TYPES]));
  return rows;
}
