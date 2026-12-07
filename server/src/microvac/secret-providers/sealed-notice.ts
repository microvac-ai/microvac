/**
 * Seam between run preparation and the sealed-vault notifier (ADR 0023): run
 * preparation reports a run parked on a sealed vault without importing the
 * interaction services. The secret provider routes install the notifier.
 */
export interface SealedVaultNotice {
  companyId: string;
  issueId: string | null;
  providerConfigId: string | null;
}

let notifier: ((notice: SealedVaultNotice) => void) | null = null;

/** Installs the notifier; returns a function that removes it. */
export function setSealedVaultNotifier(next: (notice: SealedVaultNotice) => void): () => void {
  notifier = next;
  return () => {
    if (notifier === next) notifier = null;
  };
}

/** Reports a run parked on a sealed vault. Never throws. */
export function noteSealedVault(notice: SealedVaultNotice): void {
  try {
    notifier?.(notice);
  } catch {
    // The run is parked whether or not a human could be asked.
  }
}
