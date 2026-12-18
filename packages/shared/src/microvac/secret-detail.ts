/**
 * Browser kernel slot (`dsh-client-ui-slots` list slot) where a client plugin
 * adds a section to the selected secret on the Secrets page, for example the
 * secret requests plugin's scope (ADR 0019, MON-1837). Each occupant receives
 * `{ context: SecretDetailContext }`.
 */
export const MICROVAC_SECRET_DETAIL_SLOT = "microvac.secret-detail";

/** What the Secrets page hands the secret detail slot's occupants. */
export interface SecretDetailContext {
  companyId: string;
  secretId: string;
}
