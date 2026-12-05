import { applyHook } from "./kernel/hooks.js";

/**
 * Hook point through which a plugin adds sections to an agent's task wake
 * prompt (ADR 0021: the `task-routing` plugin's routing refusal instruction).
 * The sections are appended to `paperclipTaskMarkdown`, which every adapter
 * renders. Without a handler, or when a handler fails, nothing is added.
 */
declare module "./kernel/hooks.js" {
  interface HookPoints {
    "issue.wakePrompt.sections": {
      value: string[];
      context: WakePromptContext;
    };
  }
}

export interface WakePromptContext {
  companyId: string;
  issueId: string;
  /** The agent being woken. */
  agentId: string;
}

export async function wakePromptSections(context: WakePromptContext): Promise<string[]> {
  try {
    const sections = await applyHook("issue.wakePrompt.sections", [], context);
    return Array.isArray(sections) ? sections.filter((section) => typeof section === "string" && section.trim()) : [];
  } catch {
    return [];
  }
}

