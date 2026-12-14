import { Dot, HelpCircle } from "lucide-react";
import {
  DECISION_CARD_TYPES,
  DECISION_HUE_TOKENS,
  decisionHueColorVar,
  type DecisionCardType,
  type DecisionHueToken,
} from "../lib/decision-type-colors";
import { useDecisionTypeColorPrefs } from "../hooks/useDecisionTypeColorPrefs";
import { describeError } from "@/api/errors";
import { Field } from "./agent-config-primitives";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const TYPE_LABEL: Record<DecisionCardType, string> = {
  grill_question: "Question de grill",
  gate_confirmation: "Confirmation de gate protégé",
  artifact_validation: "Validation d'artefact",
};

const TYPE_HINT: Record<DecisionCardType, string> = {
  grill_question: "ask_user_questions — une question posée avant de continuer un travail.",
  gate_confirmation: "request_confirmation — accord explicite avant une action protégée par la Constitution.",
  artifact_validation: "request_item_verdicts / request_checkbox_confirmation — verdict ou sélection sur un ou plusieurs livrables.",
};

const HUE_LABEL: Record<DecisionHueToken, string> = {
  neutral: "Gris (inerte)",
  blue: "Bleu (en cours)",
  cyan: "Cyan (turquoise)",
  amber: "Ambre (attention)",
  violet: "Violet (en revue)",
  green: "Vert (fait)",
  red: "Rouge (bloqué)",
};

/**
 * MON-1244 — "Couleurs des types de décision" (Réglages généraux >
 * Apparence). Company-wide, opt-in accent, built only from the app's
 * existing systematic status hues (never a new colour), so it can never
 * regress the dark/light tuning or the AA/colour-blind checks already done
 * for those tokens. Disabled by default: every card keeps exactly its
 * current status-only colouring until someone turns this on for the
 * company.
 *
 * Elevated from a per-browser `localStorage` preference (MON-1225): every
 * viewer in the company now sees the same mapping, set here once.
 */
export function DecisionTypeColorSettings() {
  const { prefs, setEnabled, setColor, resetToRecommended, isSaving, error } = useDecisionTypeColorPrefs();

  return (
    <div className="max-w-2xl space-y-4 border-t border-border pt-6">
      <div className="flex items-start justify-between gap-4">
        <Field
          label="Couleurs des types de décision"
          hint="Ajoute un point de couleur à côté du type de carte (grill, confirmation de gate, validation d'artefact), en plus de la couleur de statut déjà en place. Réglage de compagnie, visible par tous. Désactivé par défaut."
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={isSaving}
              className="h-4 w-4 rounded border-border"
            />
            Activer les couleurs par type de décision
          </label>
        </Field>
      </div>

      {error && (
        <span className="text-xs text-destructive">{describeError(error).body}</span>
      )}

      {prefs.enabled && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
          {DECISION_CARD_TYPES.map((type) => (
            <div key={type} className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: decisionHueColorVar(prefs.colors[type]) }}
                />
                <span className="truncate text-sm font-medium text-foreground">{TYPE_LABEL[type]}</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <HelpCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs text-xs">
                    {TYPE_HINT[type]}
                  </TooltipContent>
                </Tooltip>
              </div>
              <select
                value={prefs.colors[type]}
                onChange={(e) => setColor(type, e.target.value as DecisionHueToken)}
                disabled={isSaving}
                className="rounded-md border border-border bg-transparent px-2 py-1 text-sm"
                aria-label={`Couleur pour ${TYPE_LABEL[type]}`}
              >
                {DECISION_HUE_TOKENS.map((hue) => (
                  <option key={hue} value={hue}>
                    {HUE_LABEL[hue]}
                  </option>
                ))}
              </select>
            </div>
          ))}

          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Dot className="h-3 w-3" aria-hidden />
              La chaîne bloquée / panne garde le rouge systématique existant — aucun réglage n'est nécessaire.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={resetToRecommended} disabled={isSaving}>
              Réinitialiser la recommandation
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// Re-exported for the maquette/story and any future per-component preview.
export { TYPE_LABEL as DECISION_TYPE_LABELS };
