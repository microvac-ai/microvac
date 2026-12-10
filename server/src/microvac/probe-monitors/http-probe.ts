// Microvac probe monitors (docs/microvac/probe-monitors.md): fetch one public
// http(s) URL for an `http_content_match` monitor, with an SSRF guard.
//
// The guard runs on the addresses DNS returns, inside the socket `lookup`, so the
// address that is checked is the address the socket connects to (no DNS-rebinding
// window). IP-literal hosts skip `lookup` in Node, so they are checked up front.
// Every redirect hop goes through the same checks.

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import {
  HTTP_PROBE_MAX_BODY_BYTES,
  HTTP_PROBE_MAX_REDIRECTS,
  HTTP_PROBE_TIMEOUT_MS,
} from "@paperclipai/shared";

// Two lists: Node's BlockList matches an IPv4 address against IPv4-mapped IPv6
// ranges, which would block every IPv4 address through `::ffff:0:0/96`.
const blockedIpv4 = new BlockList();
const blockedIpv6 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata (169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) blockedIpv4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["::ffff:0:0", 96], // IPv4-mapped: may hide any IPv4 address above
  ["64:ff9b::", 96], // NAT64: same
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: embeds an IPv4 address
  ["fc00::", 7], // unique local (includes AWS metadata fd00:ec2::254)
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) blockedIpv6.addSubnet(network, prefix, "ipv6");

/**
 * True when a probe must not connect to `address`: private, loopback, link-local,
 * cloud metadata, multicast, reserved, or not an IP address at all.
 */
export function isBlockedProbeAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  if (family === 4) return blockedIpv4.check(bare, "ipv4");
  if (family === 6) return blockedIpv6.check(bare, "ipv6");
  return true;
}

export type HttpProbeFailureReason =
  | "blocked_address"
  | "dns_error"
  | "timeout"
  | "unreachable"
  | "too_many_redirects"
  | "invalid_redirect";

export type HttpProbeResult =
  | {
    ok: true;
    status: number;
    finalUrl: string;
    headers: Record<string, string>;
    body: string;
    /** True when the body was cut at the byte cap; the match ran on the first bytes. */
    truncated: boolean;
  }
  | { ok: false; reason: HttpProbeFailureReason; detail?: string };

export type ProbeResolver = (
  hostname: string,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

const defaultResolver: ProbeResolver = (hostname, callback) =>
  dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => callback(err, addresses ?? []));

class BlockedAddressError extends Error {
  readonly code = "PROBE_ADDRESS_BLOCKED";
}

/**
 * A socket `lookup` that resolves the host, refuses it when ANY returned address is
 * blocked, and otherwise hands the checked addresses to the socket.
 */
export function createGuardedLookup(input: {
  resolve?: ProbeResolver;
  isBlocked?: (address: string) => boolean;
} = {}): LookupFunction {
  const resolve = input.resolve ?? defaultResolver;
  const isBlocked = input.isBlocked ?? isBlockedProbeAddress;
  return ((hostname: string, options: { all?: boolean } | number | undefined, callback: (...args: unknown[]) => void) => {
    const all = typeof options === "object" && options !== null && options.all === true;
    resolve(hostname, (err, addresses) => {
      if (err) return callback(err);
      if (addresses.length === 0) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: "ENOTFOUND" }));
      const blocked = addresses.find((entry) => isBlocked(entry.address));
      if (blocked) return callback(new BlockedAddressError(`${hostname} resolves to a blocked address`));
      if (all) return callback(null, addresses);
      return callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  }) as unknown as LookupFunction;
}

function flattenHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return headers;
}

function failureFromError(err: unknown, signal: AbortSignal): Extract<HttpProbeResult, { ok: false }> {
  if (err instanceof BlockedAddressError) return { ok: false, reason: "blocked_address", detail: err.message };
  if (signal.aborted) return { ok: false, reason: "timeout" };
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA") return { ok: false, reason: "dns_error", detail: code };
  return { ok: false, reason: "unreachable", detail: code ?? undefined };
}

interface HopResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
}

function requestOnce(url: URL, input: {
  lookup: LookupFunction;
  signal: AbortSignal;
  maxBodyBytes: number;
}): Promise<HopResult> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(url, {
      method: "GET",
      lookup: input.lookup,
      signal: input.signal,
      // A fresh agent per request: a pooled socket could skip the lookup check.
      agent: false,
      headers: { "user-agent": "microvac-probe-monitor", accept: "*/*", "accept-encoding": "identity" },
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      const finish = () => resolve({
        status: response.statusCode ?? 0,
        headers: flattenHeaders(response.headers),
        body: Buffer.concat(chunks).toString("utf8"),
        truncated,
      });
      response.on("data", (chunk: Buffer) => {
        if (truncated) return;
        const room = input.maxBodyBytes - size;
        if (chunk.length >= room) {
          chunks.push(chunk.subarray(0, room));
          size += room;
          truncated = true;
          finish();
          response.destroy();
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
      });
      response.on("end", () => { if (!truncated) finish(); });
      response.on("error", (err) => { if (!truncated) reject(err); });
    });
    request.on("error", reject);
    request.end();
  });
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * GET `url` with the SSRF guard, a total time budget (default 10 s, redirects
 * included), a body cap (default 1 MiB) and at most 3 redirects. Never throws.
 */
export async function fetchHttpProbe(input: {
  url: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  maxRedirects?: number;
  resolve?: ProbeResolver;
  isBlocked?: (address: string) => boolean;
}): Promise<HttpProbeResult> {
  const isBlocked = input.isBlocked ?? isBlockedProbeAddress;
  const lookup = createGuardedLookup({ resolve: input.resolve, isBlocked });
  const signal = AbortSignal.timeout(input.timeoutMs ?? HTTP_PROBE_TIMEOUT_MS);
  const maxRedirects = input.maxRedirects ?? HTTP_PROBE_MAX_REDIRECTS;
  let current: URL;
  try {
    current = new URL(input.url);
  } catch {
    return { ok: false, reason: "invalid_redirect", detail: "invalid URL" };
  }
  for (let hop = 0; ; hop += 1) {
    if (current.protocol !== "http:" && current.protocol !== "https:") {
      return { ok: false, reason: "invalid_redirect", detail: `unsupported scheme ${current.protocol}` };
    }
    if (current.username || current.password) return { ok: false, reason: "invalid_redirect", detail: "credentials in URL" };
    const host = current.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isBlocked(host)) return { ok: false, reason: "blocked_address", detail: `${host} is a blocked address` };
    let result: HopResult;
    try {
      result = await requestOnce(current, { lookup, signal, maxBodyBytes: input.maxBodyBytes ?? HTTP_PROBE_MAX_BODY_BYTES });
    } catch (err) {
      return failureFromError(err, signal);
    }
    const location = result.headers.location;
    if (REDIRECT_STATUSES.has(result.status) && location) {
      if (hop >= maxRedirects) return { ok: false, reason: "too_many_redirects" };
      try {
        current = new URL(location, current);
      } catch {
        return { ok: false, reason: "invalid_redirect", detail: "invalid Location header" };
      }
      continue;
    }
    return { ok: true, status: result.status, finalUrl: current.href, headers: result.headers, body: result.body, truncated: result.truncated };
  }
}
