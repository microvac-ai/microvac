export function isClosedIssueStatus(
  status: string | null | undefined,
): status is "done" | "cancelled" {
  return status === "done" || status === "cancelled";
}
