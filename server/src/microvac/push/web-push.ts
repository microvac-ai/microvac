import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

/**
 * Web Push without a dependency: message encryption (RFC 8291, `aes128gcm`
 * content coding of RFC 8188) and VAPID authorization (RFC 8292), on Node's
 * own crypto. Keys travel as base64url, the encoding of the browser's
 * `PushSubscription` and `applicationServerKey`.
 */

export interface VapidKeys {
  /** Uncompressed P-256 public key (65 bytes), base64url. */
  publicKey: string;
  /** P-256 private scalar (32 bytes), base64url. */
  privateKey: string;
}

/** What the browser's `PushSubscription.toJSON()` returns. */
export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushRequest {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
}

const RECORD_SIZE = 4096;
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60;

const b64url = (value: Buffer) => value.toString("base64url");
const fromB64url = (value: string) => Buffer.from(value, "base64url");

function hmac(key: Buffer, data: Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()) };
}

/** Values the encryption derives; exposed so tests can check them against RFC 8291 Appendix A. */
export interface PushEncryption {
  cek: Buffer;
  nonce: Buffer;
  body: Buffer;
}

/**
 * Encrypts `plaintext` for one subscription as a single `aes128gcm` record.
 * `salt` and `senderPrivateKey` are random unless given (tests only).
 */
export function encryptPushMessage(
  subscription: PushSubscriptionJson,
  plaintext: Buffer,
  fixed: { salt?: Buffer; senderPrivateKey?: Buffer } = {},
): PushEncryption {
  const uaPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error("Invalid p256dh key");
  if (authSecret.length !== 16) throw new Error("Invalid auth secret");
  if (plaintext.length > RECORD_SIZE - 17 - 86) throw new Error("Push message too large");

  const sender = createECDH("prime256v1");
  if (fixed.senderPrivateKey) sender.setPrivateKey(fixed.senderPrivateKey);
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const salt = fixed.salt ?? randomBytes(16);

  const ecdhSecret = sender.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return { cek, nonce, body: Buffer.concat([header, asPublic, ciphertext]) };
}

/** `Authorization` header value for a push service, signed with the VAPID key (ES256 JWT). */
export function vapidAuthorization(endpoint: string, subject: string, keys: VapidKeys, now = Date.now()): string {
  const publicKey = fromB64url(keys.publicKey);
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: b64url(publicKey.subarray(1, 33)),
      y: b64url(publicKey.subarray(33, 65)),
    },
  });
  const encode = (value: object) => b64url(Buffer.from(JSON.stringify(value)));
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + VAPID_LIFETIME_SECONDS,
    sub: subject,
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** The HTTP request that delivers `payload` to one subscription. */
export function buildPushRequest(
  subscription: PushSubscriptionJson,
  payload: unknown,
  vapid: { subject: string; keys: VapidKeys },
  options: { ttlSeconds?: number; topic?: string } = {},
): PushRequest {
  const { body } = encryptPushMessage(subscription, Buffer.from(JSON.stringify(payload)));
  const headers: Record<string, string> = {
    Authorization: vapidAuthorization(subscription.endpoint, vapid.subject, vapid.keys),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(options.ttlSeconds ?? 24 * 60 * 60),
    Urgency: "high",
  };
  // A topic replaces an undelivered message with the same topic (RFC 8030 §5.4).
  if (options.topic) headers.Topic = options.topic;
  return { endpoint: subscription.endpoint, headers, body };
}

export type PushDelivery = "delivered" | "gone" | "failed";

/** Sends one request; `gone` means the subscription expired and must be dropped. */
export async function sendPushRequest(push: PushRequest, fetchImpl: typeof fetch = fetch): Promise<PushDelivery> {
  const response = await fetchImpl(push.endpoint, {
    method: "POST",
    headers: push.headers,
    body: new Uint8Array(push.body),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404 || response.status === 410) return "gone";
  return response.ok ? "delivered" : "failed";
}
