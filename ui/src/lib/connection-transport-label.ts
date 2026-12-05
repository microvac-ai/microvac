import { t as T } from "@/i18n";
import type { ToolConnection } from "@paperclipai/shared";

export function connectionTransportLabel(transport: ToolConnection["transport"]): string {
  if (transport === "mcp_remote") return T("lib.connectionTransportLabel.remoteHttp");
  if (transport === "local_stdio") return T("lib.connectionTransportLabel.localCommand");
  return "Unknown";
}

export function auditTransportLabel(transport: string): string {
  return transport === "mcp_remote" || transport === "local_stdio" ? connectionTransportLabel(transport) : transport;
}
