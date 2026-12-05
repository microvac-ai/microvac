import { t as T } from "@/i18n";
import type { AgentInstructionsFileSummary } from "@paperclipai/shared";
import { formatDate } from "@/lib/utils";

/** Missing historical metadata must never become an invented creation date. */
export function instructionFileDateLabel(file?: Pick<AgentInstructionsFileSummary, "createdAt" | "updatedAt"> | null) {
  if (file?.updatedAt && Number.isFinite(Date.parse(file.updatedAt))) return T("pages.agentDetail.instructionFileDate.lastUpdatedValue", { value: formatDate(file.updatedAt) });
  if (file?.createdAt && Number.isFinite(Date.parse(file.createdAt))) return T("pages.agentDetail.instructionFileDate.dateCreatedValue", { value: formatDate(file.createdAt) });
  return T("pages.agentDetail.instructionFileDate.dateUnavailable");
}
