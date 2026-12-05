import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { agentsApi } from "@/api/agents";
import { InlineEntitySelector, type InlineEntityOption } from "@/components/InlineEntitySelector";
import { useResolvedViewerId } from "@/hooks/useResolvedViewerId";
import { assigneeValueFromSelection, currentUserAssigneeOption, parseAssigneeValue } from "@/lib/assignees";
import { isAgentTaskTarget } from "@/lib/company-members";
import { queryKeys } from "@/lib/queryKeys";
import type { AssigneePickerProps } from "./AssigneePicker";
import { useTranslation } from "@/i18n";

export default function AssigneePickerInner({ companyId, value, onChange, disabled, className }: AssigneePickerProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const viewerId = useResolvedViewerId({ client }).userId ?? null;
  const agents = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
  });
  const options = useMemo<InlineEntityOption[]>(
    () => [
      ...currentUserAssigneeOption(viewerId),
      ...(agents.data ?? []).filter(isAgentTaskTarget).map((agent) => ({
        id: assigneeValueFromSelection({ assigneeAgentId: agent.id }),
        label: agent.name,
        searchText: `${agent.name} ${agent.role} ${agent.title ?? ""}`,
      })),
    ],
    [agents.data, viewerId],
  );
  return (
    <InlineEntitySelector
      value={assigneeValueFromSelection(value)}
      options={options}
      placeholder={t("microvac.assignee.placeholder")}
      noneLabel={t("microvac.assignee.none")}
      searchPlaceholder={t("microvac.assignee.search")}
      emptyMessage={t("microvac.assignee.empty")}
      onChange={(next) => onChange(parseAssigneeValue(next))}
      disabled={disabled}
      className={className}
      triggerDataSlot="microvac-assignee-picker"
    />
  );
}
