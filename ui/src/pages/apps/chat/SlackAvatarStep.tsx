import { useId, useState } from "react";
import {
  Download,
  ExternalLink,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";

export interface SlackAvatarProps {
  agentName: string;
  appName: string;
  avatarUrl: string;
}

/** Manual fallback shared by Slack onboarding and its Settings page. */
export function SlackAvatarContent({
  agentName,
  appName,
  avatarUrl,
  compact = false,
}: SlackAvatarProps & { compact?: boolean }) {
  const id = useId();
  const filename = `${appName.replace(/[^a-zA-Z0-9_-]+/g, "-") || "agent"}-avatar.png`;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(false);
    try {
      const response = await fetch(avatarUrl);
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("image/png")
      )
        throw new Error(T("pages.apps.chat.SlackAvatarStep.avatarUnavailable"));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="space-y-8">
      <section
        aria-labelledby={`${id}-download`}
        className="flex flex-col items-start gap-6 sm:flex-row sm:items-center"
      >
        <img
          src={avatarUrl}
          width={512}
          height={512}
          alt={T("pages.apps.chat.SlackAvatarStep.agentnameSCliptoonAvatar", { agentName })}
          className="size-40 shrink-0 rounded-lg bg-muted object-contain"
        />
        <div className="space-y-3">
          <div className="space-y-1">
            <h2 id={`${id}-download`} className="text-sm font-semibold">
              {compact
                ? T("pages.apps.chat.SlackAvatarStep.downloadYourAgentS")
                : T("pages.apps.chat.SlackAvatarStep.n1DownloadYourAgent")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {T("pages.apps.chat.SlackAvatarStep.png512512Ready")}
            </p>
          </div>
          <Button variant="outline" asChild>
            <a
              href={avatarUrl}
              download={filename}
              aria-disabled={downloading}
              onClick={(event) => {
                event.preventDefault();
                void download();
              }}
            >
              {downloading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              {T("pages.apps.chat.SlackAvatarStep.downloadAvatar")}
            </a>
          </Button>
          {downloadError && (
            <p role="alert" className="text-sm text-destructive">
              {T("pages.apps.chat.SlackAvatarStep.couldnTDownloadThe")}
            </p>
          )}
        </div>
      </section>

      <details open={compact ? undefined : true} className="space-y-4">
        <summary
          className={
            compact
              ? "cursor-pointer text-sm underline underline-offset-4"
              : "hidden"
          }
        >
          {T("pages.apps.chat.SlackAvatarStep.howToUploadIn")}
        </summary>
        <section aria-labelledby={`${id}-upload`} className="space-y-4">
          <div className="space-y-1">
            <h2 id={`${id}-upload`} className="text-sm font-semibold">
              {compact ? T("pages.apps.chat.SlackAvatarStep.uploadItInSlack") : T("pages.apps.chat.SlackAvatarStep.n2UploadItIn")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {T("pages.apps.chat.SlackAvatarStep.youLlUploadThe")}
            </p>
          </div>
          <ol className="list-decimal space-y-3 pl-5 text-sm">
            <li>
              <a
                href="https://api.slack.com/apps"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4"
              >
                {T("pages.apps.chat.SlackAvatarStep.openSlackAppSettings")}{" "}
                <ExternalLink className="inline size-3" />
              </a>{" "}
              {T("pages.apps.chat.SlackAvatarStep.andChoose")} <strong>{appName}</strong>.
            </li>
            <li>
              {T("pages.apps.chat.SlackAvatarStep.choose")} <strong>{T("pages.apps.chat.SlackAvatarStep.basicInformation")}</strong>{T("pages.apps.chat.SlackAvatarStep.thenScrollTo")}{" "}
              <strong>{T("pages.apps.chat.SlackAvatarStep.displayInformation")}</strong>.
            </li>
            <li>
              {T("pages.apps.chat.SlackAvatarStep.under")} <strong>{T("pages.apps.chat.SlackAvatarStep.appIconPreview")}</strong>{T("pages.apps.chat.SlackAvatarStep.clickTheAppIcon")}{" "}
              <span className="break-all font-mono text-xs">{filename}</span>.
            </li>
            <li>
              {T("pages.apps.chat.SlackAvatarStep.confirmTheCropThen")} <strong>{T("pages.apps.chat.SlackAvatarStep.saveChanges")}</strong> {T("pages.apps.chat.SlackAvatarStep.inSlack")}
            </li>
          </ol>
        </section>
      </details>
    </div>
  );
}


export function SlackAvatarSettings(props: SlackAvatarProps) {
  return (
    <section className="space-y-4" aria-label={T("pages.apps.chat.SlackAvatarStep.slackAvatar")}>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{T("pages.apps.chat.SlackAvatarStep.agentAvatar")}</h2>
        <p className="text-sm text-muted-foreground">
          {T("pages.apps.chat.SlackAvatarStep.useAgentnameSAvatar", { agentName: props.agentName })}
        </p>
      </div>
      <SlackAvatarContent {...props} compact />
    </section>
  );
}
