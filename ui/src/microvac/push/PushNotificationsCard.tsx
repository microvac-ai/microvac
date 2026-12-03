import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { describeError } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { microvacPushApi } from "./api";
import { browserPush, type BrowserPush } from "./browser";

const PUSH_QUERY_KEY = ["microvac", "push"] as const;

const REASON_LABELS: Record<string, string> = {
  awaiting_human_answer: "an agent asks you a question",
  agent_failed: "an agent run fails",
  blocked_by_child: "a subtask blocks its parent",
};

function describeReasons(reasons: string[]): string {
  const labels = reasons.map((reason) => REASON_LABELS[reason] ?? reason.replace(/_/g, " "));
  if (labels.length === 0) return "No event sends notifications yet; an instance admin chooses them in the Cordis plugin settings.";
  return `This device is notified when ${labels.join(", or when ")}.`;
}

/**
 * Lets a board user receive push notifications on this browser (ADR 0006).
 * Hidden when the instance has the push plugin off.
 */
export function PushNotificationsCard({ browser = browserPush }: { browser?: BrowserPush }) {
  const queryClient = useQueryClient();
  const supported = browser.supported();
  const status = useQuery({
    queryKey: PUSH_QUERY_KEY,
    enabled: supported,
    queryFn: async () => {
      const current = await browser.current();
      return microvacPushApi.status(current?.endpoint ?? null);
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: PUSH_QUERY_KEY });

  const enable = useMutation({
    mutationFn: async () => {
      const publicKey = status.data?.publicKey;
      if (!publicKey) throw new Error("Push notifications are off on this instance.");
      await microvacPushApi.subscribe(await browser.subscribe(publicKey));
    },
    onSettled: refresh,
  });
  const disable = useMutation({
    mutationFn: async () => {
      const current = await browser.current();
      if (!current) return;
      await microvacPushApi.unsubscribe(current.endpoint);
      await current.unsubscribe();
    },
    onSettled: refresh,
  });
  const test = useMutation({
    mutationFn: async () => {
      const current = await browser.current();
      if (!current) throw new Error("This browser is not subscribed.");
      return microvacPushApi.test(current.endpoint);
    },
  });

  if (supported && (status.isLoading || status.data?.enabled === false)) return null;
  const error = status.error ?? enable.error ?? disable.error ?? test.error;
  const subscribed = status.data?.subscribed === true;
  const busy = enable.isPending || disable.isPending;

  return (
    <Card className="rounded-(--rad-28) border-border/70">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4" />
          Push notifications
        </CardTitle>
        <CardDescription>
          {supported
            ? describeReasons(status.data?.reasons ?? [])
            : "This browser cannot receive push notifications. On iPhone and iPad, add the board to the Home Screen first."}
        </CardDescription>
      </CardHeader>
      {supported ? (
        <CardContent className="space-y-2 text-sm">
          <p>{subscribed ? "On for this browser." : "Off for this browser."}</p>
          {browser.permission() === "denied" ? (
            <p className="text-muted-foreground">Notifications are blocked for this site in the browser settings.</p>
          ) : null}
          {test.data ? (
            <p className="text-muted-foreground">
              {test.data.outcome === "delivered" ? "Test notification sent." : "The push service refused the test notification."}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {describeError(error, { action: "change push notifications" }).body}
            </p>
          ) : null}
        </CardContent>
      ) : null}
      {supported ? (
        <CardFooter className="justify-end gap-2">
          {subscribed ? (
            <>
              <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                Send a test
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => disable.mutate()}>
                Turn off
              </Button>
            </>
          ) : (
            <Button disabled={busy || browser.permission() === "denied"} onClick={() => enable.mutate()}>
              Turn on
            </Button>
          )}
        </CardFooter>
      ) : null}
    </Card>
  );
}
