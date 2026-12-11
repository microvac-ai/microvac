import { CheckCheck, CircleCheck } from "lucide-react";
import { Button } from "./ui/button";

export function InboxReadAction({ label, onClick, disabled, testId, scope = "done" }: { label: string; onClick: () => void; disabled: boolean; testId?: string; scope?: "done" | "all" }) {
  const Icon = scope === "done" ? CircleCheck : CheckCheck;
  return <Button type="button" variant="outline" size="icon" className="h-8 w-8 shrink-0" aria-label={label} title={label} onClick={onClick} disabled={disabled} data-testid={testId}><Icon aria-hidden="true" className="h-4 w-4" /></Button>;
}
