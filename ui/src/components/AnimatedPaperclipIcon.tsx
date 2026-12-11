import { t as T } from "@/i18n";
import type { SVGProps } from "react";
import { cn } from "../lib/utils";
import { useBlockingPageGate } from "../hooks/usePageContentReady";

export function AnimatedPaperclipIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      className={cn("microvac-thinking-icon", className)}
      aria-hidden="true"
      {...props}
    >
      <g fill="none" stroke="var(--color-white)" strokeWidth="26">
        <circle cx="256" cy="256" r="110" />
        <circle cx="256" cy="256" r="196" />
      </g>
      <polyline points="157,86 334,165 256,256 395,393" fill="none" stroke="var(--color-white)" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="var(--color-white)">
        <circle cx="256" cy="256" r="49" />
        <circle cx="334" cy="165" r="29" />
        <circle cx="395" cy="393" r="37" />
        <circle cx="157" cy="86" r="23" />
      </g>
    </svg>
  );
}

/** Full-page loading state with the animated Microvac mark. */
export function PaperclipLoading({ className }: { className?: string }) {
  // While a full-page loading state is on screen the page has not loaded.
  useBlockingPageGate();
  return (
    <div
      role="status"
      className={cn("flex min-h-dvh w-full items-center justify-center", className)}
    >
      <AnimatedPaperclipIcon className="h-24 w-24 text-muted-foreground" />
      <span className="sr-only">{T("components.AnimatedPaperclipIcon.loading")}</span>
    </div>
  );
}
