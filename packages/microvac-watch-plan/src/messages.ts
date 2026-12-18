export const NAMESPACE = "watch-plan-checklist";

export const messages = {
  en: {
    title: "Watch plan",
    loadError: "Unable to load watch plan. Please try again.",
    status: {
      pending: "Pending",
      passed: "Passed",
      failed: "Failed",
      reset: "Reset",
    },
    check: {
      pr_ci: "PR CI checks",
      pr_merge: "PR merge",
      workflow_on_sha: "Release workflow on commit",
      npm_version: "npm version published",
      http_content_match: "HTTP content match",
      external_service: "External service",
    },
    nextCheck: "Next check: {{date}}",
    pausedReason: "Paused: {{reason}}",
    restartedAt: "Restarted at commit {{sha}}",
  },
  fr: {
    title: "Plan de surveillance",
    loadError: "Impossible de charger le plan de surveillance. Réessayez.",
    status: {
      pending: "En attente",
      passed: "Réussi",
      failed: "Échoué",
      reset: "Réinitialisé",
    },
    check: {
      pr_ci: "Vérifications CI de la PR",
      pr_merge: "Fusion de la PR",
      workflow_on_sha: "Workflow de release sur le commit",
      npm_version: "Version npm publiée",
      http_content_match: "Correspondance de contenu HTTP",
      external_service: "Service externe",
    },
    nextCheck: "Prochaine vérification : {{date}}",
    pausedReason: "En pause : {{reason}}",
    restartedAt: "Redémarré sur le commit {{sha}}",
  },
};
