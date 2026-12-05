import { t as T } from "@/i18n";
import { cn } from "../lib/utils";

interface OpenCodeLogoIconProps {
  className?: string;
}

export function OpenCodeLogoIcon({ className }: OpenCodeLogoIconProps) {
  return (
    <>
      <img
        src="/brands/opencode-logo-light-square.svg"
        alt={T("components.OpenCodeLogoIcon.opencode")}
        className={cn("dark:hidden", className)}
      />
      <img
        src="/brands/opencode-logo-dark-square.svg"
        alt={T("components.OpenCodeLogoIcon.opencode")}
        className={cn("hidden dark:block", className)}
      />
    </>
  );
}
