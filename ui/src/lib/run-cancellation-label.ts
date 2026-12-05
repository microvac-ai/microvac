import { t as T } from "@/i18n";
export function runCancellationLabel(input: { grokWork?: boolean; isFailed: boolean; isPending: boolean }): string {
  if (input.grokWork) return input.isPending ? T("lib.runCancellationLabel.stoppingProductWork", { product: "Paperclip" }) : T("lib.runCancellationLabel.stopProductWork", { product: "Paperclip" });
  if (input.isFailed) return input.isPending ? "Stopping…" : "Stop";
  return input.isPending ? "Cancelling…" : "Cancel";
}
