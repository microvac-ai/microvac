import type { MicrovacPushSubscription } from "@paperclipai/shared";

/**
 * The browser side of push: the service worker's `PushManager`. Kept apart
 * from the card so tests can stand in for it.
 */
export interface BrowserPush {
  supported(): boolean;
  permission(): NotificationPermission;
  current(): Promise<PushSubscription | null>;
  subscribe(publicKey: string): Promise<MicrovacPushSubscription>;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) throw new Error("The service worker is not installed; reload the page and try again.");
  return navigator.serviceWorker.ready;
}

export const browserPush: BrowserPush = {
  supported: () =>
    typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  permission: () => Notification.permission,
  async current() {
    const existing = await navigator.serviceWorker.getRegistration();
    return existing ? existing.pushManager.getSubscription() : null;
  },
  async subscribe(publicKey) {
    if ((await Notification.requestPermission()) !== "granted") {
      throw new Error("Notifications are blocked for this site in the browser settings.");
    }
    const worker = await registration();
    const existing = await worker.pushManager.getSubscription();
    const subscription =
      existing ?? (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("The browser returned an incomplete subscription.");
    return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
  },
};
