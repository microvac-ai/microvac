import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyTextToClipboard } from "@/lib/clipboard";
import { t as T } from "@/i18n";

const DESKTOP_WIDTH = "(min-width: 40rem)";

function subscribeToViewport(notify: () => void) {
  const query = window.matchMedia?.(DESKTOP_WIDTH);
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
}

export function useMobileOnboardingViewport() {
  return useSyncExternalStore(
    subscribeToViewport,
    () => window.matchMedia?.(DESKTOP_WIDTH).matches === false,
    () => false,
  );
}

export function MobileDesktopNudge({ destination, onDismiss }: { destination: string; onDismiss: () => void }) {
  const headingId = useId();
  const handoffId = useId();
  const linkId = useId();
  const linkRef = useRef<HTMLInputElement>(null);
  const handoffRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");

  useEffect(() => {
    if (expanded) handoffRef.current?.scrollIntoView({ block: "nearest" });
  }, [expanded]);

  async function copyLink() {
    try {
      await copyTextToClipboard(destination);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
      linkRef.current?.focus();
      linkRef.current?.select();
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3 text-left sm:hidden">
      <div className="flex items-start gap-3">
        <Monitor className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={headingId} className="text-sm font-medium text-foreground">{T("components.onboarding.MobileDesktopNudge.setupIsEasierOn")}</h2>
          <p className="text-sm text-muted-foreground">{T("components.onboarding.MobileDesktopNudge.especiallyIfYouNeed")}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" variant="outline" className="h-(--sz-44px) px-2" aria-controls={handoffId} aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
          {T("components.onboarding.MobileDesktopNudge.continueOnDesktop")}
        </Button>
        <Button type="button" variant="ghost" className="h-(--sz-44px) px-2" onClick={onDismiss}>{T("components.onboarding.MobileDesktopNudge.keepGoingHere")}</Button>
      </div>
      <div id={handoffId} ref={handoffRef} hidden={!expanded}>
        {expanded && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <label htmlFor={linkId} className="text-sm text-muted-foreground">{T("components.onboarding.MobileDesktopNudge.openThisLinkOn")}</label>
            <Input id={linkId} ref={linkRef} readOnly value={destination} aria-label={T("components.onboarding.MobileDesktopNudge.desktopSetupLink")} className="text-base" onFocus={(event) => event.currentTarget.select()} />
            <Button type="button" variant="outline" className="h-(--sz-44px) self-start" onClick={() => void copyLink()}>
              {copyState === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copyState === "copied" ? T("components.onboarding.MobileDesktopNudge.linkCopied") : T("components.onboarding.MobileDesktopNudge.copySetupLink")}
            </Button>
            <span role="status" className="sr-only">{copyState === "copied" ? T("components.onboarding.MobileDesktopNudge.desktopSetupLinkCopied") : ""}</span>
            {copyState === "manual" && <p role="status" className="text-sm text-muted-foreground">{T("components.onboarding.MobileDesktopNudge.automaticCopyIsUnavailable")}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
