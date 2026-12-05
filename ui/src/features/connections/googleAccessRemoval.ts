import { t as T } from "@/i18n";
import type { AiSignInRemoval, ManagedGoogleAccessRemoval } from "@paperclipai/shared";
import type { ToastAction, ToastInput, ToastTone } from "../../context/ToastContext";

export const GOOGLE_THIRD_PARTY_ACCESS_URL = "https://myaccount.google.com/connections";

export const GOOGLE_CONTENT_DELETION_NOTICE =
  "Paperclip then deletes what agents read from Google through it: saved tool results and the transcripts of runs that used it. This starts at once. Paperclip waits for runs that are still working, and keeps trying until every step succeeds. Comments, documents and files that agents wrote into tasks stay.";

export interface GoogleAccessRemovalNotice {
  body: string;
  tone: ToastTone;
  action?: ToastAction;
}

const openGoogleAccountConnections: ToastAction = {
  get label() { return T("features.connections.googleAccessRemoval.openGoogleAccountConnections"); },
  onClick: () => { window.open(GOOGLE_THIRD_PARTY_ACCESS_URL, "_blank", "noopener,noreferrer"); },
};

export function googleAccessRemovalNotice(
  providerAccess: ManagedGoogleAccessRemoval | null | undefined,
  removed: "connection" | "credentials" = "connection",
): GoogleAccessRemovalNotice | null {
  if (providerAccess?.provider !== "google") return null;
  if (providerAccess.result === "ended") {
    return { tone: "success", body: T("features.connections.googleAccessRemoval.productSAccessTo", { product: "Paperclip" }) };
  }
  if (providerAccess.result === "ended_unconfirmed") {
    return {
      tone: "info",
      body: T("features.connections.googleAccessRemoval.productSAccessWas", { product: "Paperclip" }),
      action: openGoogleAccountConnections,
    };
  }
  if (providerAccess.result === "other_connections_remain") {
    return {
      tone: "success",
      body: T("features.connections.googleAccessRemoval.otherProductConnectionsStill", { product: "Paperclip" }),
    };
  }
  if (providerAccess.result === "retrying") {
    return {
      tone: "info",
      body: T("features.connections.googleAccessRemoval.googleDidnTConfirm", { product: "Paperclip" }),
    };
  }
  return {
    tone: "warn",
    body: T("features.connections.googleAccessRemoval.productRemovedTheRemoved", { removed, product: "Paperclip" }),
    action: openGoogleAccountConnections,
  };
}

export function aiSignInRemovalNotice(removal: AiSignInRemoval | null | undefined): GoogleAccessRemovalNotice | null {
  if (removal?.provider !== "google") return null;
  if (removal.savedSignIn === "not_deleted") {
    return { tone: "warn", body: T("features.connections.googleAccessRemoval.productCouldnTDelete", { product: "Paperclip" }) };
  }
  const kept = removal.savedSignIn === "kept_shared"
    ? T("features.connections.googleAccessRemoval.anotherConnectionStillUses", { product: "Paperclip" })
    : T("features.connections.googleAccessRemoval.productDeletedItsSaved", { product: "Paperclip" });
  return {
    tone: "info",
    body: T("features.connections.googleAccessRemoval.keptTheSignIn", { kept }),
    action: openGoogleAccountConnections,
  };
}

export function connectionRemovalToast(input: {
  title: string;
  body: string;
  providerAccess: ManagedGoogleAccessRemoval | null | undefined;
  signInRemoval?: AiSignInRemoval | null;
}): ToastInput {
  const notice = googleAccessRemovalNotice(input.providerAccess) ?? aiSignInRemovalNotice(input.signInRemoval);
  return {
    title: input.title,
    body: notice ? `${input.body} ${notice.body}` : input.body,
    tone: notice?.tone ?? "success",
    ...(notice?.action ? { action: notice.action } : {}),
  };
}

export function googleAccessRetrySummary(type: "google_access_ended" | "google_access_not_ended", details: Record<string, unknown> | null): string {
  if (type === "google_access_ended") return T("features.connections.googleAccessRemoval.googleConfirmedThatProduct", { product: "Paperclip" });
  if (details?.result === "other_connections_remain") return T("features.connections.googleAccessRemoval.googleKeptProductS", { product: "Paperclip" });
  return T("features.connections.googleAccessRemoval.productStoppedTryingTo", { product: "Paperclip" });
}
