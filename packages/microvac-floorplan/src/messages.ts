/** The Floorplan plugin's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-floorplan";

const en = {
  nav: { floorplan: "Floorplan" },
  page: {
    title: "Floorplan",
    selectCompany: "Select a company to run Floorplan on one of its projects.",
    projectLabel: "Project",
    selectProject: "Select a project…",
    noProjects: "This company has no projects yet.",
    loadingProjects: "Loading projects…",
    loadProjectsError: "Projects could not load: {{error}}",
    selectProjectPrompt: "Choose a project to see or run its Floorplan map.",
    runFloorplan: "Run Floorplan",
    running: "Running Floorplan…",
    loading: "Loading reports…",
    loadError: "Reports could not load: {{error}}",
    empty: "No Floorplan map yet for this project.",
    provenance: "Provenance",
    repository: "Repository",
    commit: "Commit mapped",
    commitUnknown: "unknown (not a git checkout)",
    floorplanVersion: "Floorplan version",
    generatedAt: "Generated at",
    statusOk: "Succeeded",
    statusRefused: "Refused",
    refusalReason: "Reason: {{reason}}",
    map: "Map",
  },
  error: {
    title: "Floorplan generation refused",
    generic: "The Floorplan request failed: {{error}}",
  },
};

const fr: typeof en = {
  nav: { floorplan: "Floorplan" },
  page: {
    title: "Floorplan",
    selectCompany: "Choisissez une entreprise pour lancer Floorplan sur un de ses projets.",
    projectLabel: "Projet",
    selectProject: "Choisissez un projet…",
    noProjects: "Cette entreprise n'a pas encore de projet.",
    loadingProjects: "Chargement des projets…",
    loadProjectsError: "Les projets n'ont pas pu être chargés : {{error}}",
    selectProjectPrompt: "Choisissez un projet pour voir ou lancer sa carte Floorplan.",
    runFloorplan: "Lancer Floorplan",
    running: "Floorplan en cours…",
    loading: "Chargement des rapports…",
    loadError: "Les rapports n'ont pas pu être chargés : {{error}}",
    empty: "Aucune carte Floorplan pour l'instant sur ce projet.",
    provenance: "Provenance",
    repository: "Dépôt",
    commit: "Commit cartographié",
    commitUnknown: "inconnu (pas un dépôt git)",
    floorplanVersion: "Version de Floorplan",
    generatedAt: "Généré le",
    statusOk: "Réussi",
    statusRefused: "Refusé",
    refusalReason: "Raison : {{reason}}",
    map: "Carte",
  },
  error: {
    title: "Génération Floorplan refusée",
    generic: "La demande Floorplan a échoué : {{error}}",
  },
};

export const messages = { en, fr };
