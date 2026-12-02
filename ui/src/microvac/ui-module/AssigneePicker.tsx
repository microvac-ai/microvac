import { lazy, Suspense } from "react";

/** A task's assignee: an agent, a board user, or nobody (both `null`). */
export interface AssigneeValue {
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

export interface AssigneePickerProps {
  companyId: string;
  value: AssigneeValue;
  onChange: (next: AssigneeValue) => void;
  disabled?: boolean;
  className?: string;
}

// The upstream entity selector is loaded on first use, like the other upstream parts of Microvac UI.
const Picker = lazy(() => import("./AssigneePickerInner"));

/**
 * The upstream assignee selector (`InlineEntitySelector`): the company's
 * agents that can take a task, "Me", and "No assignee".
 */
export function AssigneePicker(props: AssigneePickerProps) {
  return (
    <Suspense fallback={null}>
      <Picker {...props} />
    </Suspense>
  );
}
