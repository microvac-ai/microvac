/** The OpenUI cards plugin's text (Microvac UI 1.5 translation, ADR 0020): English and French. */
export const NAMESPACE = "microvac-openui-cards";

const en = {
  recommended: "Recommended",
  pros: "Pros",
  cons: "Cons",
  required: "Required",
  chart: "Chart",
  missing: "Fill in the required fields first.",
  note: "Note (optional)",
  addNote: "Add a note",
};

const fr: typeof en = {
  recommended: "Recommandé",
  pros: "Avantages",
  cons: "Inconvénients",
  required: "Obligatoire",
  chart: "Graphique",
  missing: "Remplissez d'abord les champs obligatoires.",
  note: "Note (facultative)",
  addNote: "Ajouter une note",
};

export const messages = { en, fr };
