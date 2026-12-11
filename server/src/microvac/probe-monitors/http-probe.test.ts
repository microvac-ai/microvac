import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuardedLookup, fetchHttpProbe, isBlockedProbeAddress, type ProbeResolver } from "./http-probe.js";

describe("isBlockedProbeAddress", () => {
  it("blocks private, loopback, link-local, metadata and reserved addresses", () => {
    for (const address of [
      "127.0.0.1", "127.8.9.10", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1",
      "169.254.169.254", "100.100.100.200", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
      "::1", "::", "fe80::1", "fd00:ec2::254", "fc00::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254",
      "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "[::1]", "fe80::1%eth0", "not-an-ip", "",
    ]) expect(isBlockedProbeAddress(address), address).toBe(true);
  });

  it("allows public addresses", () => {
    for (const address of ["1.1.1.1", "140.82.112.3", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4007:80c::200e"]) {
      expect(isBlockedProbeAddress(address), address).toBe(false);
    }
  });
});

function fakeResolver(table: Record<string, string[]>): ProbeResolver {
  return (hostname, callback) => {
    const addresses = table[hostname];
    if (!addresses) return callback(Object.assign(new Error("not found"), { code: "ENOTFOUND" }), []);
    callback(null, addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
  };
}

describe("createGuardedLookup", () => {
  it("refuses a host when any resolved address is blocked (DNS rebinding with mixed answers)", async () => {
    const lookup = createGuardedLookup({ resolve: fakeResolver({ "mixed.test": ["1.1.1.1", "10.0.0.5"] }) });
    const err = await new Promise((resolve) => lookup("mixed.test", { all: true }, (e) => resolve(e)));
    expect((err as Error & { code?: string })?.code).toBe("PROBE_ADDRESS_BLOCKED");
  });

  it("hands the checked public addresses to the socket", async () => {
    const lookup = createGuardedLookup({ resolve: fakeResolver({ "ok.test": ["1.1.1.1"] }) });
    const single = await new Promise((resolve) => lookup("ok.test", {}, (_e, address, family) => resolve([address, family])));
    expect(single).toEqual(["1.1.1.1", 4]);
  });
});

describe("fetchHttpProbe", () => {
  let server: http.Server;
  let port = 0;
  // The test server listens on loopback, so tests that must reach it pass an
  // `isBlocked` that allows 127.0.0.1 and resolve their test host names to it.
  const allowLoopback = (address: string) => address !== "127.0.0.1" && isBlockedProbeAddress(address);
  const resolve = fakeResolver({ "probe.test": ["127.0.0.1"], "internal.test": ["10.0.0.7"] });

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/version") {
        res.setHeader("x-release", "0.2.0-rc.58");
        res.end("{\"version\":\"0.2.0-rc.58\"}");
      } else if (req.url === "/big") {
        res.end("x".repeat(64 * 1024));
      } else if (req.url === "/to-internal") {
        res.statusCode = 302;
        res.setHeader("location", `http://internal.test:${port}/version`);
        res.end();
      } else if (req.url === "/to-metadata") {
        res.statusCode = 302;
        res.setHeader("location", "http://169.254.169.254/latest/meta-data/");
        res.end();
      } else if (req.url === "/loop") {
        res.statusCode = 302;
        res.setHeader("location", "/loop");
        res.end();
      } else if (req.url === "/to-file") {
        res.statusCode = 302;
        res.setHeader("location", "file:///etc/passwd");
        res.end();
      } else if (req.url === "/redirect") {
        res.statusCode = 301;
        res.setHeader("location", "/version");
        res.end();
      } else if (req.url === "/slow") {
        setTimeout(() => res.end("late"), 2_000);
      } else {
        res.statusCode = 404;
        res.end("missing");
      }
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  it("refuses loopback and metadata hosts with the default guard", async () => {
    expect(await fetchHttpProbe({ url: `http://127.0.0.1:${port}/version` })).toMatchObject({ ok: false, reason: "blocked_address" });
    expect(await fetchHttpProbe({ url: "http://169.254.169.254/latest/meta-data/" })).toMatchObject({ ok: false, reason: "blocked_address" });
    expect(await fetchHttpProbe({ url: `http://[::1]:${port}/` })).toMatchObject({ ok: false, reason: "blocked_address" });
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/version`, resolve })).toMatchObject({ ok: false, reason: "blocked_address" });
  });

  it("fetches the body and headers of an allowed host and follows redirects", async () => {
    const result = await fetchHttpProbe({ url: `http://probe.test:${port}/redirect`, resolve, isBlocked: allowLoopback });
    expect(result).toMatchObject({ ok: true, status: 200, body: "{\"version\":\"0.2.0-rc.58\"}", truncated: false });
    expect(result.ok && result.headers["x-release"]).toBe("0.2.0-rc.58");
    expect(result.ok && result.finalUrl).toBe(`http://probe.test:${port}/version`);
  });

  it("checks every redirect hop", async () => {
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/to-internal`, resolve, isBlocked: allowLoopback }))
      .toMatchObject({ ok: false, reason: "blocked_address" });
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/to-metadata`, resolve, isBlocked: allowLoopback }))
      .toMatchObject({ ok: false, reason: "blocked_address" });
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/to-file`, resolve, isBlocked: allowLoopback }))
      .toMatchObject({ ok: false, reason: "invalid_redirect" });
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/loop`, resolve, isBlocked: allowLoopback }))
      .toMatchObject({ ok: false, reason: "too_many_redirects" });
  });

  it("caps the body and times out", async () => {
    const big = await fetchHttpProbe({ url: `http://probe.test:${port}/big`, resolve, isBlocked: allowLoopback, maxBodyBytes: 1000 });
    expect(big).toMatchObject({ ok: true, truncated: true });
    expect(big.ok && big.body.length).toBe(1000);
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/slow`, resolve, isBlocked: allowLoopback, timeoutMs: 200 }))
      .toMatchObject({ ok: false, reason: "timeout" });
  });

  it("reports DNS failures and non-2xx responses", async () => {
    expect(await fetchHttpProbe({ url: "http://nowhere.test/", resolve })).toMatchObject({ ok: false, reason: "dns_error" });
    expect(await fetchHttpProbe({ url: `http://probe.test:${port}/missing`, resolve, isBlocked: allowLoopback }))
      .toMatchObject({ ok: true, status: 404 });
  });
});
