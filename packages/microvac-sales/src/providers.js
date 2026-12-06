// @ts-check
/**
 * Calls to the outside services of the sales plugin. Every function receives
 * its `fetch`, so tests never touch the network, and its credentials as
 * arguments: they are resolved by the server from the Microvac vault and
 * never logged. Errors name the service and the HTTP status, never a secret.
 */

export const GUMROAD_API = "https://api.gumroad.com/v2";
export const BLUESKY_PDS = "https://bsky.social";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos";

/** Pages of `GET /v2/sales` read at most per call (Gumroad pages hold 10 sales). */
export const GUMROAD_MAX_PAGES = 50;

/** Bluesky's limit on a post's text, in graphemes; counted as code points here. */
export const BLUESKY_MAX_CHARS = 300;

/** @typedef {typeof fetch} Fetch */

export class ProviderError extends Error {
  /** @param {string} service @param {string} message @param {number | null} [status] */
  constructor(service, message, status = null) {
    super(`${service}: ${message}`);
    this.name = "ProviderError";
    this.service = service;
    this.status = status;
  }
}

/** @param {Response} response @param {string} service @param {string} step */
async function json(response, service, step) {
  if (!response.ok) throw new ProviderError(service, `${step} failed with HTTP ${response.status}`, response.status);
  try {
    return /** @type {Record<string, any>} */ (await response.json());
  } catch {
    throw new ProviderError(service, `${step} returned invalid JSON`, response.status);
  }
}

/**
 * Every sale of the seller since `after` (YYYY-MM-DD), all pages.
 * @param {{ fetch: Fetch, token: string, after?: string | null }} input
 * @returns {Promise<Record<string, unknown>[]>}
 */
export async function listGumroadSales({ fetch, token, after = null }) {
  /** @type {Record<string, unknown>[]} */
  const sales = [];
  /** @type {string | null} */
  let pageKey = null;
  for (let page = 0; page < GUMROAD_MAX_PAGES; page += 1) {
    const url = new URL(`${GUMROAD_API}/sales`);
    if (after) url.searchParams.set("after", after);
    if (pageKey) url.searchParams.set("page_key", pageKey);
    // Gumroad reads `access_token` from the query; the URL is never logged.
    url.searchParams.set("access_token", token);
    const body = await json(await fetch(url, { headers: { accept: "application/json" } }), "Gumroad", "listing sales");
    if (body.success === false) throw new ProviderError("Gumroad", String(body.message ?? "listing sales was refused"));
    if (Array.isArray(body.sales)) sales.push(...body.sales);
    pageKey = typeof body.next_page_key === "string" && body.next_page_key ? body.next_page_key : null;
    if (!pageKey) return sales;
  }
  return sales;
}

/**
 * The byte range of `needle` in `text`, UTF-8, as Bluesky facets count it.
 * @param {string} text @param {string} needle
 */
function byteRange(text, needle) {
  const index = text.lastIndexOf(needle);
  if (index < 0) return null;
  const encoder = new TextEncoder();
  const byteStart = encoder.encode(text.slice(0, index)).length;
  return { byteStart, byteEnd: byteStart + encoder.encode(needle).length };
}

/**
 * Posts `text` followed by the tracked `link` on Bluesky, with a link facet.
 * @param {{ fetch: Fetch, handle: string, appPassword: string, text: string, link: string, langs?: string[], pds?: string, now: Date }} input
 * @returns {Promise<{ uri: string, url: string }>}
 */
export async function postToBluesky({ fetch, handle, appPassword, text, link, langs, pds = BLUESKY_PDS, now }) {
  const full = `${text.trim()}\n\n${link}`;
  if ([...full].length > BLUESKY_MAX_CHARS) {
    throw new ProviderError("Bluesky", `the post and its link exceed ${BLUESKY_MAX_CHARS} characters`);
  }
  const session = await json(
    await fetch(`${pds}/xrpc/com.atproto.server.createSession`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: handle, password: appPassword }),
    }),
    "Bluesky",
    "signing in",
  );
  const did = String(session.did ?? "");
  const accessJwt = String(session.accessJwt ?? "");
  if (!did || !accessJwt) throw new ProviderError("Bluesky", "signing in returned no session");
  const range = byteRange(full, link);
  /** @type {Record<string, unknown>} */
  const record = { $type: "app.bsky.feed.post", text: full, createdAt: now.toISOString() };
  if (langs?.length) record.langs = langs;
  if (range) record.facets = [{ index: range, features: [{ $type: "app.bsky.richtext.facet#link", uri: link }] }];
  const created = await json(
    await fetch(`${pds}/xrpc/com.atproto.repo.createRecord`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${accessJwt}` },
      body: JSON.stringify({ repo: did, collection: "app.bsky.feed.post", record }),
    }),
    "Bluesky",
    "creating the post",
  );
  const uri = String(created.uri ?? "");
  const rkey = uri.split("/").at(-1);
  if (!uri || !rkey) throw new ProviderError("Bluesky", "creating the post returned no record");
  return { uri, url: `https://bsky.app/profile/${handle}/post/${rkey}` };
}

/**
 * OAuth client of `YOUTUBE_CLIENT_JSON`: the file Google Cloud gives for a
 * desktop (`installed`) or web client, or its inner object.
 * @param {string} raw
 * @returns {{ clientId: string, clientSecret: string }}
 */
export function parseGoogleClient(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProviderError("YouTube", "YOUTUBE_CLIENT_JSON is not valid JSON");
  }
  const inner = parsed?.installed ?? parsed?.web ?? parsed;
  const clientId = typeof inner?.client_id === "string" ? inner.client_id : "";
  const clientSecret = typeof inner?.client_secret === "string" ? inner.client_secret : "";
  if (!clientId || !clientSecret) throw new ProviderError("YouTube", "YOUTUBE_CLIENT_JSON has no client_id and client_secret");
  return { clientId, clientSecret };
}

/**
 * Uploads a Short (resumable upload of `videos.insert`), public, not made for kids.
 * @param {{
 *   fetch: Fetch, clientJson: string, refreshToken: string,
 *   title: string, description: string, tags?: string[],
 *   video: { bytes: Uint8Array, contentType: string },
 * }} input
 * @returns {Promise<{ videoId: string, url: string }>}
 */
export async function uploadYouTubeShort({ fetch, clientJson, refreshToken, title, description, tags = [], video }) {
  const client = parseGoogleClient(clientJson);
  const token = await json(
    await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
    }),
    "YouTube",
    "refreshing the access token",
  );
  const accessToken = String(token.access_token ?? "");
  if (!accessToken) throw new ProviderError("YouTube", "refreshing the access token returned no token");
  const metadata = {
    snippet: { title: title.slice(0, 100), description: description.slice(0, 5000), tags, categoryId: "27" },
    status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
  };
  const start = await fetch(`${YOUTUBE_UPLOAD_URL}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": video.contentType,
      "x-upload-content-length": String(video.bytes.byteLength),
    },
    body: JSON.stringify(metadata),
  });
  if (!start.ok) throw new ProviderError("YouTube", `starting the upload failed with HTTP ${start.status}`, start.status);
  const location = start.headers.get("location");
  if (!location) throw new ProviderError("YouTube", "starting the upload returned no upload URL");
  const uploaded = await json(
    await fetch(location, {
      method: "PUT",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": video.contentType },
      body: /** @type {BodyInit} */ (/** @type {unknown} */ (video.bytes)),
    }),
    "YouTube",
    "uploading the video",
  );
  const videoId = String(uploaded.id ?? "");
  if (!videoId) throw new ProviderError("YouTube", "uploading the video returned no id");
  return { videoId, url: `https://youtube.com/shorts/${videoId}` };
}
