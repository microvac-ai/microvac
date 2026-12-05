import { t as T } from "@/i18n";
import { Button } from "@/components/ui/button";
import { InlineBanner } from "@/components/InlineBanner";
import { ConnectionChoiceList } from "../ConnectionChoiceList";

/** Shared presentation for account reuse, including the requested external app. */
export function RemoteMcpAccountChoice({
  providerName,
  upstreamServiceName,
  connections,
  pendingId,
  error,
  onSelect,
  onCancel,
  onConnectNew,
}: {
  providerName: string;
  upstreamServiceName?: string;
  connections: { id: string; name: string }[];
  pendingId?: string | null;
  error?: string | null;
  onSelect: (id: string) => void;
  onCancel?: () => void;
  onConnectNew: () => void;
}) {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">
          {upstreamServiceName
            ? T("features.connections.remoteMcp.RemoteMcpAccountChoice.connectUpstreamservicenameThroughProvidername", { upstreamServiceName, providerName })
            : T("features.connections.remoteMcp.RemoteMcpAccountChoice.connectProvidername", { providerName })}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {T("features.connections.remoteMcp.RemoteMcpAccountChoice.useAnExistingConnection")}
        </p>
      </div>
      {upstreamServiceName && (
        <InlineBanner compact>
          {T("features.connections.remoteMcp.RemoteMcpAccountChoice.providernameIsAnExternal", { providerName, upstreamServiceName })}
        </InlineBanner>
      )}
      <ConnectionChoiceList
        choices={connections.map((connection) => ({
          ...connection,
          description: T("features.connections.remoteMcp.RemoteMcpAccountChoice.providerAccountAvailable"),
        }))}
        pendingId={pendingId}
        onSelect={onSelect}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="ghost"
          disabled={Boolean(pendingId)}
          onClick={onCancel}
        >
          {T("features.connections.remoteMcp.RemoteMcpAccountChoice.cancel")}
        </Button>
        <Button disabled={Boolean(pendingId)} onClick={onConnectNew}>
          {T("features.connections.remoteMcp.RemoteMcpAccountChoice.connectNew")}
        </Button>
      </div>
    </div>
  );
}
