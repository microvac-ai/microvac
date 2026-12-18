import { useMemo } from "react";
import { MICROVAC_SECRET_DETAIL_SLOT, type SecretDetailContext } from "@paperclipai/shared";
import { MicrovacSlotHost } from "../kernel/paperclip-slots";

/**
 * Microvac hook point on the selected secret of the Secrets page: client
 * plugins add their sections here (`microvac.secret-detail`), for example
 * the secret requests plugin's scope (ADR 0019, MON-1837).
 */
export function SecretDetailSlot({ companyId, secretId }: SecretDetailContext) {
  const context = useMemo<SecretDetailContext>(() => ({ companyId, secretId }), [companyId, secretId]);
  return <MicrovacSlotHost slotKey={MICROVAC_SECRET_DETAIL_SLOT} context={context} />;
}
