import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { injectKernelHtml, renderIndexInjections, shellPeer, WebCarrier, webCarrierFetch } from "./web-carrier.js";

let root: Context | undefined;

async function boot() {
  root = new Context();
  await root.plugin(WebCarrier);
  return root;
}

afterEach(async () => {
  await root?.fiber.dispose();
  root = undefined;
});

const shell = "<html><head><title>x</title></head><body><div id=\"root\"></div></body></html>";

describe("web carrier", () => {
  it("serves requests under a registered prefix route", async () => {
    const ctx = await boot();
    ctx.webServer.register({
      kind: "prefix",
      path: "/plugins",
      auth: "anonymous",
      resource: (request) => new Response(`bundle ${new URL(request.url).search}`),
    });
    const response = await webCarrierFetch(new Request("http://host/plugins/??a.js&rev=1"));
    expect(await response?.text()).toBe("bundle ??a.js&rev=1");
  });

  it("leaves unmatched paths and route 404s to the next handler", async () => {
    const ctx = await boot();
    ctx.webServer.register({ kind: "prefix", path: "/plugins", auth: "anonymous", resource: () => new Response("", { status: 404 }) });
    expect(await webCarrierFetch(new Request("http://host/pluginsx/a"))).toBeUndefined();
    expect(await webCarrierFetch(new Request("http://host/MON/issues"))).toBeUndefined();
    expect(await webCarrierFetch(new Request("http://host/plugins/missing"))).toBeUndefined();
  });

  it("drops a route when the plugin that registered it stops", async () => {
    const ctx = await boot();
    const fiber = ctx.plugin((child: Context) => {
      child.inject(["webServer"], (scoped) => {
        scoped.webServer.register({ kind: "prefix", path: "/plugins", auth: "anonymous", resource: () => new Response("ok") });
      });
    });
    await fiber;
    expect(await webCarrierFetch(new Request("http://host/plugins/a"))).toBeDefined();
    await fiber.dispose();
    expect(await webCarrierFetch(new Request("http://host/plugins/a"))).toBeUndefined();
  });

  it("injects the rows plugins contribute into the HTML shell", async () => {
    const ctx = await boot();
    ctx.on("webserver/index-inject", (table) => {
      table.push({ kind: "script", placement: "head", text: "window.boot = 1" });
      table.push({ kind: "global", name: "__BOOT__", value: { url: "plugins/a.js", tag: "</script>" } });
      table.push({ kind: "script-src", placement: "body", src: "plugins/??a.js&rev=1" });
      table.push({ kind: "script-preload", src: "plugins/??b.js&rev=2" });
    });
    const html = injectKernelHtml(shell);
    const head = html.slice(0, html.indexOf("</head>"));
    const body = html.slice(html.indexOf("<body>"));
    expect(head).toContain("<script>window.boot = 1</script>");
    expect(head).toContain('<link rel="preload" as="script" href="/plugins/??b.js&rev=2">');
    expect(head).toContain("\\u003c/script>");
    expect(head).not.toContain("</script>\"");
    expect(body).toContain('<script src="/plugins/??a.js&rev=1"></script></body>');
    expect(head.indexOf("window.boot")).toBeLessThan(head.indexOf("__BOOT__"));
  });

  it("renders the shell for the peer it is given, anonymous by default", async () => {
    const ctx = await boot();
    const seen: unknown[] = [];
    ctx.on("webserver/index-inject", (_table, peer) => void seen.push(peer.principal?.kind));
    injectKernelHtml(shell);
    injectKernelHtml(shell, shellPeer({ type: "board" }));
    expect(seen).toEqual(["anonymous", "owner"]);
  });

  it("treats only signed-in board users as the owner peer", () => {
    expect(shellPeer({ type: "board" })).toEqual({ principal: { kind: "owner" } });
    expect(shellPeer({ type: "agent" })).toEqual({ principal: { kind: "anonymous" } });
    expect(shellPeer({ type: "none" })).toEqual({ principal: { kind: "anonymous" } });
    expect(shellPeer(undefined)).toEqual({ principal: { kind: "anonymous" } });
  });

  it("serializes sources as URLs, so a source cannot leave its attribute", () => {
    const { head } = renderIndexInjections([
      { kind: "script-src", placement: "head", src: 'plugins/a.js?x="><img src=x onerror=alert(1)>' },
      { kind: "script-preload", src: "https://cdn.test/a b.js\"<>" },
    ]);
    expect(head).toBe(
      '<script src="/plugins/a.js?x=%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E"></script>'
        + '<link rel="preload" as="script" href="https://cdn.test/a%20b.js%22%3C%3E">',
    );
  });

  it("returns the shell unchanged when no kernel runs", () => {
    expect(injectKernelHtml(shell)).toBe(shell);
  });

  it("keeps absolute and external sources as they are", () => {
    expect(renderIndexInjections([
      { kind: "script-src", placement: "head", src: "/plugins/a.js" },
      { kind: "script-src", placement: "head", src: "https://cdn.test/a.js" },
      { kind: "script-src", placement: "head", src: "//cdn.test/b.js" },
    ]).head).toBe(
      '<script src="/plugins/a.js"></script><script src="https://cdn.test/a.js"></script>'
        + '<script src="//cdn.test/b.js"></script>',
    );
  });
});
