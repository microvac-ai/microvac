/** The task routing plugin's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-task-routing";

const en = {
  selectCompany: "Select a company to set up task routing.",
  loadError: "Task routing settings could not be loaded: {{error}}",
  loading: "Loading task routing settings…",
  saved: "Task routing settings saved",
  notSaved: "Task routing settings not saved",
  section: "Task routing",
  title: "Task routing for this company",
  description:
    "Assigns todo tasks created without assignee to an agent from their routing cards (the agent's capabilities), with a project and run settings. Uses this company's decision model.",
  readOnly: "You need the right to manage AI connections to change these settings.",
  enabled: "Route unassigned tasks",
  projectRouting: "Also choose a project for root tasks without one",
  minProbability: "Minimum confidence",
  minMargin: "Minimum margin over the next agent",
  hesitation: "When routing hesitates",
  hesitationCard: "Ask on the task (top 3 agents)",
  hesitationFallback: "Assign a fallback agent",
  fallbackAgent: "Fallback agent",
  chooseAgent: "Choose an agent",
  allowlist: "Model allowlist",
  allowlistHint:
    "Models and efforts routing may pick, and the only ones agents may set on a task. Empty: routing keeps each agent's model and agents are not limited.",
  model: "Model",
  effort: "Effort",
  effortPlaceholder: "Effort (optional)",
  whenToUse: "When to use",
  remove: "Remove",
  addModel: "Add a model",
  saving: "Saving…",
  save: "Save task routing",
};

const fr: typeof en = {
  selectCompany: "Choisissez une entreprise pour configurer l'aiguillage des tâches.",
  loadError: "Les réglages d'aiguillage n'ont pas pu être chargés : {{error}}",
  loading: "Chargement des réglages d'aiguillage…",
  saved: "Réglages d'aiguillage enregistrés",
  notSaved: "Réglages d'aiguillage non enregistrés",
  section: "Aiguillage des tâches",
  title: "Aiguillage des tâches de cette entreprise",
  description:
    "Assigne les tâches à faire créées sans responsable à un agent d'après ses fiches d'aiguillage (ses compétences), avec un projet et des réglages de run. Utilise le modèle de décision de cette entreprise.",
  readOnly: "Il vous faut le droit de gérer les connexions IA pour modifier ces réglages.",
  enabled: "Aiguiller les tâches sans responsable",
  projectRouting: "Choisir aussi un projet pour les tâches racines qui n'en ont pas",
  minProbability: "Confiance minimale",
  minMargin: "Marge minimale sur l'agent suivant",
  hesitation: "Quand l'aiguillage hésite",
  hesitationCard: "Demander sur la tâche (3 meilleurs agents)",
  hesitationFallback: "Assigner un agent de repli",
  fallbackAgent: "Agent de repli",
  chooseAgent: "Choisir un agent",
  allowlist: "Modèles autorisés",
  allowlistHint:
    "Les modèles et niveaux d'effort que l'aiguillage peut choisir, et les seuls que les agents peuvent mettre sur une tâche. Vide : l'aiguillage garde le modèle de chaque agent et les agents ne sont pas limités.",
  model: "Modèle",
  effort: "Effort",
  effortPlaceholder: "Effort (facultatif)",
  whenToUse: "Quand l'utiliser",
  remove: "Retirer",
  addModel: "Ajouter un modèle",
  saving: "Enregistrement…",
  save: "Enregistrer l'aiguillage",
};

export const messages = { en, fr };
