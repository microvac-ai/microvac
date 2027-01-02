import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { t as T } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { classifyError, describeError } from "@/api/errors";
import { publicationsApi, publicationText, type Publication } from "@/api/publications";
import { copyTextToClipboard } from "@/lib/clipboard";

/**
 * The connector-less LinkedIn channel (MON-2211, slice B.4): "to publish"
 * status with a copy-text button and a field to paste the published link
 * back; an invalid link re-surfaces the server's own validation error
 * (MON-2117) instead of a generic one. Split out of Planning.sections.tsx
 * to keep that file under the 500-line lint limit.
 */
export function ManualPublication({
  publication,
  companyId,
  invalidateList,
}: {
  publication: Publication;
  companyId: string;
  invalidateList: () => void;
}) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const outcome = useMutation({
    mutationFn: () => publicationsApi.recordOutcome(companyId, publication.id, publication.version, "published", link),
    onSuccess: () => { setError(null); invalidateList(); },
    onError: (err: unknown) => {
      const body = err && typeof err === "object" && "body" in err ? err.body : null;
      const details = body && typeof body === "object" && "details" in body ? body.details : null;
      const invalidLink = Array.isArray(details) && details.some((issue) => Array.isArray(issue?.path) && issue.path[0] === "link");
      setError(invalidLink ? T("pages.Planning.invalidPublishedLink") : describeError(err, { action: T("pages.Planning.recordPublished") }).body);
      if (classifyError(err) === "conflict") invalidateList();
    },
  });
  const text = publicationText(publication.content);
  return (
    <div className="w-full min-w-0 space-y-2">
      <Badge variant="secondary">{T("pages.Planning.toPublish")}</Badge>
      <p className="whitespace-pre-wrap break-words text-sm">{text}</p>
      <Button size="sm" variant="outline" onClick={async () => {
        try { await copyTextToClipboard(text); setCopied(true); setError(null); }
        catch { setError(T("pages.Planning.copyFailed")); }
      }}>{copied ? T("pages.Planning.copied") : T("pages.Planning.copyText")}</Button>
      <div className="flex flex-wrap gap-2">
        <input aria-label={T("pages.Planning.publishedLink")} value={link} onChange={(event) => setLink(event.target.value)} className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground" />
        <Button size="sm" disabled={outcome.isPending || !link.trim()} onClick={() => outcome.mutate()}>{T("pages.Planning.recordPublished")}</Button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
