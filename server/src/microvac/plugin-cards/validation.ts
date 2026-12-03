import {
  PLUGIN_CARD_MAX_BYTES,
  type CreatePluginCardPayload,
  type PluginCardPayload,
  type PluginCardResult,
  type RespondPluginCard,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { applyHook } from "../kernel/hooks.js";

/**
 * Hook point through which the plugin owning a plugin card validates it
 * (ADR 0015). A handler answers only for its own plugin key
 * (`context.payload.plugin`) and returns the value unchanged otherwise; when
 * nobody answers, the plugin is not active and the card is refused.
 */
declare module "../kernel/hooks.js" {
  interface HookPoints {
    "interaction.pluginCard.validate": {
      value: PluginCardValidation;
      context: PluginCardValidationContext;
    };
  }
}

export type PluginCardValidation =
  | { status: "unhandled" }
  /** `actions`: action ids the card declares (create phase); `summary`: readable answer (respond phase). */
  | { status: "valid"; actions?: string[]; summary?: string | null }
  | { status: "invalid"; errors: string[] };

interface PluginCardValidationScope {
  companyId: string;
  issueId: string;
  title: string;
}

export type PluginCardValidationContext =
  | (PluginCardValidationScope & { phase: "create"; payload: CreatePluginCardPayload })
  | (PluginCardValidationScope & {
      phase: "respond";
      payload: PluginCardPayload;
      response: RespondPluginCard["pluginCard"];
    });

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function pluginInactive(plugin: string) {
  return unprocessable(`Plugin "${plugin}" is not active: it cannot validate this card.`, {
    code: "plugin_card_plugin_inactive",
    plugin,
  });
}

function invalid(plugin: string, errors: string[]) {
  const listed = errors.length ? errors.join("; ") : "invalid card";
  return unprocessable(`Plugin "${plugin}" rejected the card: ${listed}`, {
    code: "plugin_card_invalid",
    plugin,
    errors,
  });
}

/** Validates a new card through its plugin; returns the payload to store (with its declared actions). */
export async function preparePluginCard(
  scope: PluginCardValidationScope,
  payload: CreatePluginCardPayload,
): Promise<PluginCardPayload> {
  if (byteLength(payload.body) > PLUGIN_CARD_MAX_BYTES) {
    throw unprocessable(`Card body exceeds ${PLUGIN_CARD_MAX_BYTES} bytes`, { code: "plugin_card_too_large" });
  }
  const verdict = await applyHook(
    "interaction.pluginCard.validate",
    { status: "unhandled" },
    { ...scope, phase: "create", payload },
  );
  if (verdict.status === "unhandled") throw pluginInactive(payload.plugin);
  if (verdict.status === "invalid") throw invalid(payload.plugin, verdict.errors);
  return { ...payload, actions: [...new Set(verdict.actions ?? [])] };
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatValue).join(", ");
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** Generic readable answer, used when the plugin gives none: « Option B · budget = 300 ». */
export function summarizePluginCardAnswer(response: RespondPluginCard["pluginCard"]): string {
  const parts = [
    response.actionId ?? "Seen",
    ...Object.entries(response.values).map(([key, value]) => `${key} = ${formatValue(value)}`),
  ];
  const note = response.note?.trim();
  return note ? `${parts.join(" · ")}\n\n${note}` : parts.join(" · ");
}

/** Validates an answer through the card's plugin; returns the result to store. */
export async function resolvePluginCardAnswer(
  scope: PluginCardValidationScope,
  payload: PluginCardPayload,
  response: RespondPluginCard["pluginCard"],
): Promise<PluginCardResult> {
  if (payload.actions.length === 0) {
    // "Seen" on a presentation card: nothing for the plugin to check, so it
    // works even when the plugin is disabled.
    if (response.actionId !== null || Object.keys(response.values).length > 0) {
      throw unprocessable("A presentation card is only acknowledged: send actionId null and no values", {
        code: "plugin_card_invalid_action",
      });
    }
    const note = response.note?.trim() || null;
    return { version: 1, actionId: null, values: {}, note, summaryMarkdown: note ? `Seen\n\n${note}` : "Seen" };
  }
  if (response.actionId === null || !payload.actions.includes(response.actionId)) {
    throw unprocessable(`actionId must be one of: ${payload.actions.join(", ")}`, {
      code: "plugin_card_invalid_action",
    });
  }
  if (byteLength(JSON.stringify(response.values)) > PLUGIN_CARD_MAX_BYTES) {
    throw unprocessable(`Answer values exceed ${PLUGIN_CARD_MAX_BYTES} bytes`, { code: "plugin_card_too_large" });
  }
  const verdict = await applyHook(
    "interaction.pluginCard.validate",
    { status: "unhandled" },
    { ...scope, phase: "respond", payload, response },
  );
  if (verdict.status === "unhandled") throw pluginInactive(payload.plugin);
  if (verdict.status === "invalid") throw invalid(payload.plugin, verdict.errors);
  return {
    version: 1,
    actionId: response.actionId,
    values: response.values,
    note: response.note?.trim() || null,
    summaryMarkdown: verdict.summary?.trim() || summarizePluginCardAnswer(response),
  };
}
