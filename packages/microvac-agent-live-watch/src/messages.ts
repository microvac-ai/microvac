export const NAMESPACE = "agent-live-watch";

export const messages = {
  en: {
    toggle: {
      open: "Live",
      close: "Hide live",
    },
    panel: {
      title: "Agent output (live)",
      noRun: "No agent run is active on this task right now.",
      accessLost: "You no longer have access to this task's live output.",
      empty: "Waiting for the first event…",
    },
  },
  fr: {
    toggle: {
      open: "En direct",
      close: "Masquer le direct",
    },
    panel: {
      title: "Sortie de l'agent (direct)",
      noRun: "Aucun run d'agent actif sur cette tâche pour l'instant.",
      accessLost: "Vous n'avez plus accès à la sortie en direct de cette tâche.",
      empty: "En attente du premier événement…",
    },
  },
};
