import { t as T } from "@/i18n";
import type { CaseStatus as CaseStatusValue } from "@/api/cases";
import { StatusBadge } from "@/components/StatusBadge";

export const CASE_STATUS_LABELS: Record<CaseStatusValue, string> = {
  get draft() { return T("components.cases.CaseStatus.draft"); },
  get in_progress() { return T("components.cases.CaseStatus.inProgress"); },
  get in_review() { return T("components.cases.CaseStatus.inReview"); },
  get approved() { return T("components.cases.CaseStatus.approved"); },
  get done() { return T("components.cases.CaseStatus.done"); },
  get cancelled() { return T("components.cases.CaseStatus.cancelled"); },
};

export function CaseStatus({ status, className }: { status: CaseStatusValue; className?: string }) {
  return <StatusBadge status={status} label={CASE_STATUS_LABELS[status]} className={className} />;
}
