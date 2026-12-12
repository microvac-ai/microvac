const UI_DEFAULTS = { enableStreamlinedUi: true, enableCombinedInboxTasks: true } as const;

export function microvacUiDefaults(raw: unknown) {
  const stored = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : {};
  return {
    enableStreamlinedUi: typeof stored.enableStreamlinedUi === "boolean" ? stored.enableStreamlinedUi : UI_DEFAULTS.enableStreamlinedUi,
    enableCombinedInboxTasks: typeof stored.enableCombinedInboxTasks === "boolean" ? stored.enableCombinedInboxTasks : UI_DEFAULTS.enableCombinedInboxTasks,
  };
}
