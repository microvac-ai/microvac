import { useCallback, useEffect, useState } from "react";
import {
  DECISION_CARD_TYPES,
  readDecisionTypeColorPrefs,
  writeDecisionTypeColorPrefs,
  RECOMMENDED_DECISION_TYPE_COLORS,
  STORAGE_EVENT,
  type DecisionCardType,
  type DecisionHueToken,
  type DecisionTypeColorPrefs,
} from "../lib/decision-type-colors";

/**
 * MON-1225 — the viewer's personal "colour by decision type" preference.
 * Local to this browser (see CompanyAppearanceSettings' note on the
 * company-wide follow-up); every mounted instance stays in sync within the
 * tab via the `decision-type-colors-changed` event.
 */
export function useDecisionTypeColorPrefs() {
  const [prefs, setPrefs] = useState<DecisionTypeColorPrefs>(() => readDecisionTypeColorPrefs());

  useEffect(() => {
    const onChange = () => setPrefs(readDecisionTypeColorPrefs());
    window.addEventListener(STORAGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(STORAGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const setEnabled = useCallback((enabled: boolean) => {
    const next = { ...readDecisionTypeColorPrefs(), enabled };
    writeDecisionTypeColorPrefs(next);
    setPrefs(next);
  }, []);

  const setColor = useCallback((type: DecisionCardType, hue: DecisionHueToken) => {
    const current = readDecisionTypeColorPrefs();
    const next = { ...current, colors: { ...current.colors, [type]: hue } };
    writeDecisionTypeColorPrefs(next);
    setPrefs(next);
  }, []);

  const resetToRecommended = useCallback(() => {
    const current = readDecisionTypeColorPrefs();
    const next: DecisionTypeColorPrefs = {
      enabled: current.enabled,
      colors: { ...current.colors },
    };
    for (const type of DECISION_CARD_TYPES) {
      next.colors[type] = RECOMMENDED_DECISION_TYPE_COLORS[type];
    }
    writeDecisionTypeColorPrefs(next);
    setPrefs(next);
  }, []);

  return { prefs, setEnabled, setColor, resetToRecommended };
}
