/** The Blocked plugin's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-blocked";

const en = {
  nav: { blocked: "Blocked" },
  page: {
    selectCompany: "Select a company to see its blocked tasks.",
    title: "Blocked",
    stuck: "{{count}} stuck",
    total_one: "{{count}} cause total",
    total_other: "{{count}} causes total",
    loadError: "Blocked tasks could not load: {{error}}",
    retry: "Retry",
    loading: "Loading blocked tasks…",
    empty: "Nothing is blocked.",
  },
  sort: { label: "Sort", byType: "By type", chronological: "Chronological" },
  badge: { agentFailed: "Agent failed", awaitingHuman: "Waiting on human", agentRunning: "Agent working", projectPaused: "Project paused" },
  card: {
    chain: "Blocked chain",
    retryRun: "Retry run",
    retrying: "Retrying…",
    unblock: "Unblock",
    unblocking: "Unblocking…",
    report: "Report to agent",
    reporting: "Reporting…",
    reassign: "Reassign",
  },
  toast: {
    runRestarted: "Run restarted",
    nothingStarted: "Nothing started",
    retryFailed: "Retry failed",
    reassigned: "Task reassigned",
    reassignFailed: "Reassign failed",
    unblocked: "Task unblocked",
    unblockedBody: "It is back in To do.",
    unblockFailed: "Unblock failed",
    reported: "Reported in {{identifier}}",
    reportedSubtask: "Reported in a subtask",
    reportFailed: "Report failed",
  },
};

const fr: typeof en = {
  nav: { blocked: "Bloquées" },
  page: {
    selectCompany: "Choisissez une entreprise pour voir ses tâches bloquées.",
    title: "Bloquées",
    stuck: "{{count}} coincées",
    total_one: "{{count}} cause au total",
    total_other: "{{count}} causes au total",
    loadError: "Les tâches bloquées n'ont pas pu être chargées : {{error}}",
    retry: "Réessayer",
    loading: "Chargement des tâches bloquées…",
    empty: "Rien n'est bloqué.",
  },
  sort: { label: "Tri", byType: "Par type", chronological: "Chronologique" },
  badge: { agentFailed: "Échec de l'agent", awaitingHuman: "Attend un humain", agentRunning: "Agent au travail", projectPaused: "Projet en pause" },
  card: {
    chain: "Chaîne de blocage",
    retryRun: "Relancer le run",
    retrying: "Relance…",
    unblock: "Débloquer",
    unblocking: "Déblocage…",
    report: "Signaler à l'agent",
    reporting: "Signalement…",
    reassign: "Réassigner",
  },
  toast: {
    runRestarted: "Run relancé",
    nothingStarted: "Rien n'a démarré",
    retryFailed: "La relance a échoué",
    reassigned: "Tâche réassignée",
    reassignFailed: "La réassignation a échoué",
    unblocked: "Tâche débloquée",
    unblockedBody: "Elle est de retour dans À faire.",
    unblockFailed: "Le déblocage a échoué",
    reported: "Signalé dans {{identifier}}",
    reportedSubtask: "Signalé dans une sous-tâche",
    reportFailed: "Le signalement a échoué",
  },
};

export const messages = { en, fr };
