/** The Archify plugin's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-archify";

const en = {
  nav: { archify: "Archify" },
  page: {
    title: "Archify",
    selectCompany: "Select a company to see its Archify reports.",
    loading: "Loading reports…",
    loadError: "Reports could not load: {{error}}",
    retry: "Retry",
    runAnalysis: "Run a new analysis",
    running: "Analysis running…",
    empty: "No analysis yet.",
    provenance: "Provenance",
    repository: "Repository",
    commit: "Commit analyzed",
    commitUnknown: "unknown (not a git checkout)",
    archifyVersion: "Archify version",
    analyzedAt: "Analyzed at",
    status: "Status",
    statusOk: "Succeeded",
    statusRefused: "Refused",
    refusalReason: "Reason: {{reason}}",
    findings: "Findings",
    licenses: {
      title: "Licenses and provenance",
      summary: "Archify 3.3.5 is distributed under Apache-2.0 (with MIT-licensed portions and third-party dependencies); full inventory, notices and unresolved items:",
      link: "doc/archify-distribution/README.md",
    },
  },
  error: {
    title: "Archify analysis refused",
    generic: "The analysis request failed: {{error}}",
  },
};

const fr: typeof en = {
  nav: { archify: "Archify" },
  page: {
    title: "Archify",
    selectCompany: "Choisissez une entreprise pour voir ses rapports Archify.",
    loading: "Chargement des rapports…",
    loadError: "Les rapports n'ont pas pu être chargés : {{error}}",
    retry: "Réessayer",
    runAnalysis: "Lancer une nouvelle analyse",
    running: "Analyse en cours…",
    empty: "Aucune analyse pour l'instant.",
    provenance: "Provenance",
    repository: "Dépôt",
    commit: "Commit analysé",
    commitUnknown: "inconnu (pas un dépôt git)",
    archifyVersion: "Version d'Archify",
    analyzedAt: "Analysé le",
    status: "Statut",
    statusOk: "Réussi",
    statusRefused: "Refusé",
    refusalReason: "Raison : {{reason}}",
    findings: "Constats",
    licenses: {
      title: "Licences et provenance",
      summary: "Archify 3.3.5 est distribué sous Apache-2.0 (avec des portions sous licence MIT et des dépendances tierces) ; inventaire complet, notices et éléments non résolus :",
      link: "doc/archify-distribution/README.md",
    },
  },
  error: {
    title: "Analyse Archify refusée",
    generic: "La demande d'analyse a échoué : {{error}}",
  },
};

export const messages = { en, fr };
