import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useToastPosition, type ToastPosition } from "@/context/ToastContext";
import { t as T } from "@/i18n";

const OPTIONS: Array<{ value: ToastPosition; label: string }> = [
  { value: "left", get label() { return T("components.ToastPositionSettings.left"); } },
  { value: "right", get label() { return T("components.ToastPositionSettings.right"); } },
];

/**
 * Personal browser preference for which side toast notifications stack
 * from. Saved to this browser only (same storage model as the theme
 * toggle), and read live by `ToastViewport`.
 */
export function ToastPositionSettings() {
  const { position, setPosition } = useToastPosition();

  return (
    <Card className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center gap-2">
        <Bell className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-base font-semibold">{T("components.ToastPositionSettings.notificationPosition")}</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        {T("components.ToastPositionSettings.chooseWhichSideToast")}
      </p>
      <div className="inline-flex rounded-md border border-border/60 p-1" role="group" aria-label={T("components.ToastPositionSettings.notificationPosition")}>
        {OPTIONS.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={position === option.value}
            onClick={() => setPosition(option.value)}
            className={cn(
              "min-w-20",
              position === option.value && "bg-accent text-accent-foreground",
            )}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </Card>
  );
}
