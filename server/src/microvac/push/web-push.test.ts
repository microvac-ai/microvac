import { createDecipheriv, createPublicKey, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildPushRequest,
  encryptPushMessage,
  generateVapidKeys,
  sendPushRequest,
  vapidAuthorization,
  type PushSubscriptionJson,
} from "./web-push.js";

/** RFC 8291 §5 and Appendix A. */
const rfc = {
  subscription: {
    endpoint: "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
    keys: {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    },
  } satisfies PushSubscriptionJson,
  senderPrivateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  plaintext: "When I grow up, I want to be a watermelon",
  cek: "oIhVW04MRdy2XN9CiKLxTg",
  nonce: "4h_95klXJ5E_qnoN",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("web push encryption (RFC 8291)", () => {
  it("reproduces the RFC 8291 example byte for byte", () => {
    const result = encryptPushMessage(rfc.subscription, Buffer.from(rfc.plaintext), {
      salt: Buffer.from(rfc.salt, "base64url"),
      senderPrivateKey: Buffer.from(rfc.senderPrivateKey, "base64url"),
    });
    expect(result.cek.toString("base64url")).toBe(rfc.cek);
    expect(result.nonce.toString("base64url")).toBe(rfc.nonce);
    expect(result.body.toString("base64url")).toBe(rfc.body);
  });

  it("uses a fresh salt and sender key for every message", () => {
    const first = encryptPushMessage(rfc.subscription, Buffer.from("hi"));
    const second = encryptPushMessage(rfc.subscription, Buffer.from("hi"));
    expect(first.body.subarray(0, 16)).not.toEqual(second.body.subarray(0, 16));
    // The receiver decrypts with the derived key: the plaintext ends with the 0x02 delimiter.
    const ciphertext = first.body.subarray(86);
    const decipher = createDecipheriv("aes-128-gcm", first.cek, first.nonce, { authTagLength: 16 });
    decipher.setAuthTag(ciphertext.subarray(-16));
    const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
    expect(plain).toEqual(Buffer.from("hi\x02"));
  });

  it("rejects malformed subscription keys", () => {
    expect(() => encryptPushMessage({ ...rfc.subscription, keys: { ...rfc.subscription.keys, p256dh: "AAAA" } }, Buffer.from("x"))).toThrow(/p256dh/);
    expect(() => encryptPushMessage({ ...rfc.subscription, keys: { ...rfc.subscription.keys, auth: "AAAA" } }, Buffer.from("x"))).toThrow(/auth/);
  });
});

describe("VAPID (RFC 8292)", () => {
  it("signs a JWT for the push service origin that the public key verifies", () => {
    const keys = generateVapidKeys();
    const now = Date.UTC(2026, 11, 2);
    const header = vapidAuthorization(rfc.subscription.endpoint, "mailto:admin@example.com", keys, now);
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(match[4]).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(match[1], "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(Buffer.from(match[2], "base64url").toString())).toEqual({
      aud: "https://push.example.net",
      exp: now / 1000 + 12 * 60 * 60,
      sub: "mailto:admin@example.com",
    });
    const raw = Buffer.from(keys.publicKey, "base64url");
    const publicKey = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") },
    });
    const valid = verify(
      "sha256",
      Buffer.from(`${match[1]}.${match[2]}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(match[3], "base64url"),
    );
    expect(valid).toBe(true);
  });
});

describe("delivery", () => {
  const vapid = { subject: "mailto:admin@example.com", keys: generateVapidKeys() };

  it("posts the encrypted payload with the push headers and never follows redirects", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const push = buildPushRequest(rfc.subscription, { title: "BLK-1" }, vapid, { topic: "issue-1" });
    expect(await sendPushRequest(push, fetchImpl as unknown as typeof fetch)).toBe("delivered");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(rfc.subscription.endpoint);
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "86400", Topic: "issue-1", Urgency: "high" });
  });

  it("reports an expired subscription as gone and other errors as failed", async () => {
    const push = buildPushRequest(rfc.subscription, {}, vapid);
    for (const [status, outcome] of [[404, "gone"], [410, "gone"], [500, "failed"], [302, "failed"]] as const) {
      const fetchImpl = async () => new Response(null, { status });
      expect(await sendPushRequest(push, fetchImpl as unknown as typeof fetch)).toBe(outcome);
    }
  });
});
