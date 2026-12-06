import { describe, expect, it } from "vitest";
import {
  ProviderError,
  listGumroadSales,
  parseGoogleClient,
  postToBluesky,
  uploadYouTubeShort,
} from "../src/providers.js";

type Call = { url: string; init: RequestInit | undefined };

/** A fake `fetch` answering the queued responses in order and recording each call. */
function fakeFetch(responses: Array<Response | (() => Response)>) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected call to ${String(input)}`);
    return typeof next === "function" ? next() : next;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

function ok(body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } });
}

const NOW = new Date("2026-12-10T12:00:00.000Z");
// Placeholder credentials of the fakes; no real secret appears in tests.
const TOKEN = "test-token";

describe("listGumroadSales", () => {
  it("reads every page with the page key", async () => {
    const { fetch, calls } = fakeFetch([
      ok({ success: true, sales: [{ id: "a" }, { id: "b" }], next_page_key: "k2" }),
      ok({ success: true, sales: [{ id: "c" }] }),
    ]);
    const sales = await listGumroadSales({ fetch, token: TOKEN, after: "2026-11-01" });
    expect(sales.map((sale) => sale.id)).toEqual(["a", "b", "c"]);
    const first = new URL(calls[0]!.url);
    expect(first.origin + first.pathname).toBe("https://api.gumroad.com/v2/sales");
    expect(first.searchParams.get("after")).toBe("2026-11-01");
    expect(new URL(calls[1]!.url).searchParams.get("page_key")).toBe("k2");
  });

  it("fails on an HTTP error or a refused answer, without the token in the message", async () => {
    const http = fakeFetch([new Response("nope", { status: 401 })]);
    const error = await listGumroadSales({ fetch: http.fetch, token: TOKEN }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toBe("Gumroad: listing sales failed with HTTP 401");
    expect((error as Error).message).not.toContain(TOKEN);
    const refused = fakeFetch([ok({ success: false, message: "The access token is invalid" })]);
    await expect(listGumroadSales({ fetch: refused.fetch, token: TOKEN })).rejects.toThrow("Gumroad: The access token is invalid");
  });
});

describe("postToBluesky", () => {
  const input = { handle: "kitsunewisp.bsky.social", appPassword: "app-pass", text: "Learn Japanese with stories 🦊", link: "https://kitsunewisp.com/engawa?utm_source=bluesky", now: NOW };

  it("signs in, then creates a post with a link facet in UTF-8 bytes", async () => {
    const { fetch, calls } = fakeFetch([
      ok({ did: "did:plc:abc", accessJwt: "jwt" }),
      ok({ uri: "at://did:plc:abc/app.bsky.feed.post/3kxyz", cid: "c" }),
    ]);
    const result = await postToBluesky({ fetch, ...input, langs: ["en"] });
    expect(result).toEqual({ uri: "at://did:plc:abc/app.bsky.feed.post/3kxyz", url: "https://bsky.app/profile/kitsunewisp.bsky.social/post/3kxyz" });
    expect(calls[0]!.url).toBe("https://bsky.social/xrpc/com.atproto.server.createSession");
    expect(calls[1]!.url).toBe("https://bsky.social/xrpc/com.atproto.repo.createRecord");
    expect((calls[1]!.init!.headers as Record<string, string>).authorization).toBe("Bearer jwt");
    const body = JSON.parse(String(calls[1]!.init!.body));
    expect(body.repo).toBe("did:plc:abc");
    expect(body.collection).toBe("app.bsky.feed.post");
    expect(body.record.text).toBe(`${input.text}\n\n${input.link}`);
    expect(body.record.langs).toEqual(["en"]);
    expect(body.record.createdAt).toBe(NOW.toISOString());
    const facet = body.record.facets[0];
    const bytes = new TextEncoder().encode(body.record.text);
    expect(new TextDecoder().decode(bytes.slice(facet.index.byteStart, facet.index.byteEnd))).toBe(input.link);
    expect(facet.features[0]).toEqual({ $type: "app.bsky.richtext.facet#link", uri: input.link });
  });

  it("refuses a post too long before signing in", async () => {
    const { fetch, calls } = fakeFetch([]);
    await expect(postToBluesky({ fetch, ...input, text: "x".repeat(300) })).rejects.toThrow(/exceed 300/);
    expect(calls).toHaveLength(0);
  });

  it("reports a failed sign-in by its status", async () => {
    const { fetch } = fakeFetch([new Response("", { status: 401 })]);
    await expect(postToBluesky({ fetch, ...input })).rejects.toThrow("Bluesky: signing in failed with HTTP 401");
  });
});

describe("YouTube", () => {
  const clientJson = JSON.stringify({ installed: { client_id: "cid", client_secret: "csecret" } });

  it("reads installed, web or flat client files", () => {
    expect(parseGoogleClient(clientJson)).toEqual({ clientId: "cid", clientSecret: "csecret" });
    expect(parseGoogleClient(JSON.stringify({ web: { client_id: "w", client_secret: "s" } }))).toEqual({ clientId: "w", clientSecret: "s" });
    expect(parseGoogleClient(JSON.stringify({ client_id: "f", client_secret: "s" }))).toEqual({ clientId: "f", clientSecret: "s" });
    expect(() => parseGoogleClient("{")).toThrow("YOUTUBE_CLIENT_JSON is not valid JSON");
    expect(() => parseGoogleClient("{}")).toThrow(/no client_id/);
  });

  it("refreshes the token, starts a resumable upload, then sends the bytes", async () => {
    const { fetch, calls } = fakeFetch([
      ok({ access_token: "at" }),
      new Response(null, { status: 200, headers: { location: "https://upload.example/session-1" } }),
      ok({ id: "vid123" }),
    ]);
    const bytes = new Uint8Array([1, 2, 3]);
    const result = await uploadYouTubeShort({
      fetch,
      clientJson,
      refreshToken: "rt",
      title: "Engawa #Shorts",
      description: "Learn Japanese https://kitsunewisp.com/engawa",
      tags: ["japanese"],
      video: { bytes, contentType: "video/mp4" },
    });
    expect(result).toEqual({ videoId: "vid123", url: "https://youtube.com/shorts/vid123" });
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(calls[0]!.init!.body));
    expect(Object.fromEntries(form)).toEqual({ client_id: "cid", client_secret: "csecret", refresh_token: "rt", grant_type: "refresh_token" });
    expect(calls[1]!.url).toBe("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status");
    const headers = calls[1]!.init!.headers as Record<string, string>;
    expect(headers["x-upload-content-length"]).toBe("3");
    const metadata = JSON.parse(String(calls[1]!.init!.body));
    expect(metadata.status).toEqual({ privacyStatus: "public", selfDeclaredMadeForKids: false });
    expect(metadata.snippet.title).toBe("Engawa #Shorts");
    expect(calls[2]!.url).toBe("https://upload.example/session-1");
    expect(calls[2]!.init!.method).toBe("PUT");
    expect(calls[2]!.init!.body).toBe(bytes);
  });

  it("stops when the upload session has no location", async () => {
    const { fetch } = fakeFetch([ok({ access_token: "at" }), new Response(null, { status: 200 })]);
    await expect(
      uploadYouTubeShort({ fetch, clientJson, refreshToken: "rt", title: "t", description: "d", video: { bytes: new Uint8Array([1]), contentType: "video/mp4" } }),
    ).rejects.toThrow("YouTube: starting the upload returned no upload URL");
  });
});
