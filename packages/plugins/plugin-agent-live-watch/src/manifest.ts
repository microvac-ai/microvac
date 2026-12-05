import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

/**
 * MON-1233 — Suivi live d'une tâche agent en cours.
 *
 * V1 scope: a single detail tab on the issue page, showing the live output
 * of the issue's active execution run (if any). No run control
 * (pause/stop/message), no multi-agent dashboard, no long-term history —
 * see the issue description for the full rationale.
 */

export const PLUGIN_ID = "agent-live-watch";
export const PLUGIN_VERSION = "0.1.0";

export const SLOT_IDS = {
  issueDetailTab: "agent-live-watch.issue-tab",
} as const;

export const EXPORT_NAMES = {
  issueDetailTab: "IssueLiveRunTab",
} as const;

const manifest: PaperclipPluginManifestV1 = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: PLUGIN_VERSION,
  displayName: "Suivi live de tâche agent",
  description:
    "Affiche en direct la sortie de l'agent pendant qu'il exécute une tâche sur l'issue, sans rafraîchissement manuel.",
  author: "Paperclip",
  categories: ["ui"],
  capabilities: ["ui.detailTab.register"],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui",
  },
  ui: {
    slots: [
      {
        type: "detailTab",
        id: SLOT_IDS.issueDetailTab,
        displayName: "Live",
        exportName: EXPORT_NAMES.issueDetailTab,
        entityTypes: ["issue"],
      },
    ],
  },
};

export default manifest;
