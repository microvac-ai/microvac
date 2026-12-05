/** The Wayfinder Map's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-wayfinder";

const en = {
  progress: "Progress",
  done: "{{done}} / {{total}} done",
  childrenDone: "Children done",
  questions: "Open questions",
  noQuestion: "No question waiting for an answer.",
  plan: "Plan",
  noPlan: "No plan yet.",
  noPlanDocument: "No plan document",
  noChild: "No sub-task yet: the Wayfinder task creates them as it maps the initiative.",
  loading: "Loading the map…",
  loadError: "Could not load the map: {{error}}.",
  unknownError: "unknown error",
  group: { grilling: "Grilling", research: "Research", plan: "Plan", delivery: "Delivery", other: "Other" },
};

const fr: typeof en = {
  progress: "Avancement",
  done: "{{done}} / {{total}} terminées",
  childrenDone: "Sous-tâches terminées",
  questions: "Questions ouvertes",
  noQuestion: "Aucune question n'attend de réponse.",
  plan: "Plan",
  noPlan: "Pas encore de plan.",
  noPlanDocument: "Pas de document de plan",
  noChild: "Pas encore de sous-tâche : la tâche Wayfinder les crée en cartographiant l'initiative.",
  loading: "Chargement de la carte…",
  loadError: "La carte n'a pas pu être chargée : {{error}}.",
  unknownError: "erreur inconnue",
  group: { grilling: "Interrogatoire", research: "Recherche", plan: "Plan", delivery: "Livraison", other: "Autres" },
};

export const messages = { en, fr };
