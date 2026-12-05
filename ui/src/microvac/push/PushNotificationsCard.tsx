import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { describeError } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { t, useTranslation } from "@/i18n";
import { microvacPushApi } from "./api";
import { browserPush, type BrowserPush } from "./browser";

const PUSH_QUERY_KEY = ["microvac", "push"] as const;

function reasonLabel(reason: string): string {
  switch (reason) {
    case "awaiting_human_answer": return t("microvac.push.reason.awaitingHumanAnswer");
    case "agent_failed": return t("microvac.push.reason.agentFailed");
    case "blocked_by_child": return t("microvac.push.reason.blockedByChild");
    default: return reason.replace(/_/g, " ");
  }
}

function describeReasons(reasons: string[]): string {
  const labels = reasons.map(reasonLabel);
  if (labels.length === 0) return t("microvac.push.noReasons");
  return t("microvac.push.reasons", { reasons: labels.join(t("microvac.push.reasonSeparator")) });
}

/**
 * Lets a board user receive push notifications on this browser (ADR 0006).
 * Hidden when the instance has the push plugin off.
 */
export function PushNotificationsCard({ browser = browserPush }: { browser?: BrowserPush }) {
  const { t } = useTranslation();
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
      if (!publicKey) throw new Error(t("microvac.push.offOnInstance"));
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
      if (!current) throw new Error(t("microvac.push.notSubscribed"));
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
          {t("microvac.push.title")}
        </CardTitle>
        <CardDescription>
          {supported
            ? describeReasons(status.data?.reasons ?? [])
            : t("microvac.push.unsupported")}
        </CardDescription>
      </CardHeader>
      {supported ? (
        <CardContent className="space-y-2 text-sm">
          <p>{subscribed ? t("microvac.push.on") : t("microvac.push.off")}</p>
          {browser.permission() === "denied" ? (
            <p className="text-muted-foreground">{t("microvac.push.blocked")}</p>
          ) : null}
          {test.data ? (
            <p className="text-muted-foreground">
              {test.data.outcome === "delivered" ? t("microvac.push.testSent") : t("microvac.push.testRefused")}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {describeError(error, { action: t("microvac.push.errorAction") }).body}
            </p>
          ) : null}
        </CardContent>
      ) : null}
      {supported ? (
        <CardFooter className="justify-end gap-2">
          {subscribed ? (
            <>
              <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                {t("microvac.push.sendTest")}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => disable.mutate()}>
                {t("microvac.push.turnOff")}
              </Button>
            </>
          ) : (
            <Button disabled={busy || browser.permission() === "denied"} onClick={() => enable.mutate()}>
              {t("microvac.push.turnOn")}
            </Button>
          )}
        </CardFooter>
      ) : null}
    </Card>
  );
}
