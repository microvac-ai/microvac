import { createContext, useContext, useMemo, type ReactNode } from "react";
import { QueryClientContext, QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { useOptionalCompany } from "@/context/CompanyContext";
import { useOptionalToastActions } from "@/context/ToastContext";
import { LiveEventSubscriptionContext } from "@/context/LiveUpdatesProvider";

/**
 * The browser kernel renders slot occupants in its own React root, through
 * portals into the outlets of Paperclip's root (`paperclip-slots.tsx`). A
 * portal keeps the contexts of the root that renders it, so an occupant would
 * see none of the page's providers. Each outlet captures what the Microvac UI
 * hooks read (query client, selected company, toasts, live subscription) and the kernel root
 * provides it again around that outlet's portal. Router hooks are not bridged.
 */
export interface HostBridge {
  queryClient: QueryClient | undefined;
  company: ReturnType<typeof useOptionalCompany>;
  toast: ReturnType<typeof useOptionalToastActions>;
  liveSubscription: React.ContextType<typeof LiveEventSubscriptionContext>;
}

const HostBridgeContext = createContext<HostBridge | null>(null);

/** What the page around an outlet provides, captured where the outlet renders. */
export function useCaptureHostBridge(): HostBridge {
  const queryClient = useContext(QueryClientContext);
  const company = useOptionalCompany();
  const toast = useOptionalToastActions();
  const liveSubscription = useContext(LiveEventSubscriptionContext);
  return useMemo(() => ({ queryClient, company, toast, liveSubscription }), [queryClient, company, toast, liveSubscription]);
}

/** Provides an outlet's captured page contexts to what the kernel root renders into it. */
export function HostBridgeProvider({ bridge, children }: { bridge: HostBridge | undefined; children: ReactNode }) {
  if (bridge === undefined) return <>{children}</>;
  const bridged = <LiveEventSubscriptionContext.Provider value={bridge.liveSubscription}><HostBridgeContext.Provider value={bridge}>{children}</HostBridgeContext.Provider></LiveEventSubscriptionContext.Provider>;
  return bridge.queryClient ? <QueryClientProvider client={bridge.queryClient}>{bridged}</QueryClientProvider> : bridged;
}

/** The page contexts bridged to a slot occupant, or null outside a kernel portal. */
export function useHostBridge(): HostBridge | null {
  return useContext(HostBridgeContext);
}
