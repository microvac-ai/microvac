import { z } from "zod";
import type { MicrovacConfigActor } from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import type { ConfigService } from "../config/service.js";
import { inMcpCall, type McpCallScope } from "./card.js";

/**
 * The config tools on Microvac's MCP endpoint (ADR 0013): the same service
 * as the REST routes and Daneel's tools, for a human's MCP session. Only an
 * instance admin whose connection holds `paperclip:configure` gets them.
 * Writes come from an LLM (the client's assistant), so risky ones wait for
 * a configuration confirmation (ADR 0014).
 */

export const CONFIG_TOOL_SCOPE = "paperclip:configure";

const describeSchema = z.object({ query: z.string().max(200).optional() }).strict();
const readSchema = z.object({ keys: z.array(z.string().min(1).max(300)).min(1).max(100) }).strict();
const setSchema = z.object({ key: z.string().min(1).max(300), value: z.unknown() }).strict();
const undoSchema = z.object({ change: z.number().int().positive() }).strict();

interface ConfigTool {
  name: string;
  description: string;
  schema: z.ZodType;
  write: boolean;
}

export const CONFIG_TOOLS: ConfigTool[] = [
  {
    name: "microvac_config_describe",
    description:
      "Lists Microvac's configuration keys (instance settings, Microvac policy, plugins in microvac.yml) with their current values, types and risk, plus the skills of the matching plugins. `query` filters by words.",
    schema: describeSchema,
    write: false,
  },
  {
    name: "microvac_config_read",
    description: "Reads the current values of configuration keys. Secrets read as \"set\" or \"unset\".",
    schema: readSchema,
    write: false,
  },
  {
    name: "microvac_config_set",
    description:
      "Changes one configuration key. Safe changes apply at once and are journaled. Risky changes return status \"pending\": the human confirms in a card the model never sees, and the result tells what they answered. A secret returns status \"secret_link\" with the page where the human types it.",
    schema: setSchema,
    write: true,
  },
  {
    name: "microvac_config_undo",
    description: "Restores the value that journal change `change` replaced. The undo is a new journal entry and follows the same confirmation rules.",
    schema: undoSchema,
    write: true,
  },
];

export function isConfigTool(name: string): boolean {
  return CONFIG_TOOLS.some((tool) => tool.name === name);
}

/** Tool descriptors for `tools/list`. */
export function configToolList() {
  return CONFIG_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.schema) as { type: "object"; properties: Record<string, unknown> },
    annotations: { readOnlyHint: !tool.write, destructiveHint: tool.write, idempotentHint: !tool.write, openWorldHint: false },
  }));
}

export interface ConfigToolCaller extends McpCallScope {
  /** The MCP connection (OAuth grant) that calls. */
  grantId: string;
}

function textResult(result: Record<string, unknown>, isError = false) {
  return { isError, content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result };
}

/**
 * Runs a config tool. A risky write asked by elicitation is applied (or
 * refused) before the call returns, and the result carries the answer.
 */
export async function callConfigTool(service: ConfigService, caller: ConfigToolCaller, name: string, args: unknown) {
  const tool = CONFIG_TOOLS.find((candidate) => candidate.name === name);
  if (!tool) return textResult({ outcome: "rejected", message: `Unknown tool ${name}` }, true);
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) {
    return textResult(
      { outcome: "rejected", message: "Invalid tool arguments", issues: parsed.error.issues.map((issue) => issue.message) },
      true,
    );
  }
  const actor: MicrovacConfigActor = { type: "mcp", id: caller.userId };
  const context = { actor, origin: "direct" as const };
  try {
    return await inMcpCall(caller, async () => {
      switch (tool.name) {
        case "microvac_config_describe":
          return textResult({ ...(await service.describe((parsed.data as z.infer<typeof describeSchema>).query)) });
        case "microvac_config_read":
          return textResult({ ...(await service.read((parsed.data as z.infer<typeof readSchema>).keys)) });
        default: {
          const result =
            tool.name === "microvac_config_set"
              ? await service.set((parsed.data as z.infer<typeof setSchema>).key, (parsed.data as z.infer<typeof setSchema>).value, context)
              : await service.undo((parsed.data as z.infer<typeof undoSchema>).change, context);
          if (result.status !== "pending" || !result.confirmation || result.confirmation.interactionId) {
            return textResult({ ...result });
          }
          // Answered in the client's card: apply or close it now.
          await service.settleConfirmations();
          const confirmation = (await service.confirmation(result.confirmation.id)) ?? result.confirmation;
          return textResult({ ...result, status: confirmation.status === "applied" ? "applied" : "pending", confirmation });
        }
      }
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return textResult({ outcome: "rejected", status: error.status, message: error.message, details: error.details ?? null }, true);
    }
    throw error;
  }
}
