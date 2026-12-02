/** `GET /microvac/push`: whether the instance sends push notifications, and how to subscribe. */
export interface MicrovacPushStatus {
  enabled: boolean;
  /** VAPID public key (base64url) for `PushManager.subscribe({ applicationServerKey })`. */
  publicKey: string | null;
  /** Block reason ids that notify. */
  reasons: string[];
  /** True when the `endpoint` query parameter is a subscription of the signed-in user. */
  subscribed: boolean;
}

/** `POST /microvac/push/subscriptions`: what `PushSubscription.toJSON()` returns. */
export interface MicrovacPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
