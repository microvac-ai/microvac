import { t as T } from "@/i18n";
import type { CloudStackPortfolio } from "@/api/cloud";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const label = T("components.SidebarSlackFeedback.slackTheProductTeam", { product: "Paperclip" });

export function SidebarSlackFeedback({ feedback, className }: {
  feedback: NonNullable<CloudStackPortfolio["slackFeedback"]>;
  className: string;
}) {
  const triggerClass = cn("group flex size-8 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className);
  const logo = <img src="/brands/apps/slack.svg" alt="" className="size-4 grayscale group-hover:grayscale-0 group-focus-visible:grayscale-0" />;
  return (
    <Dialog>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <button type="button" aria-label={label} className={triggerClass}>{logo}</button>
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{T("components.SidebarSlackFeedback.yourPrivateSlackChannel")}</DialogTitle>
          <DialogDescription>
            {"message" in feedback ? feedback.message : T("components.SidebarSlackFeedback.openYourSharedChannel", { product: "Paperclip" })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {"href" in feedback ? (
            <Button asChild><a href={feedback.href} target="_blank" rel="noreferrer">{T("components.SidebarSlackFeedback.openSlackChannel")}</a></Button>
          ) : (
            <DialogClose asChild><Button>{T("components.SidebarSlackFeedback.gotIt")}</Button></DialogClose>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
