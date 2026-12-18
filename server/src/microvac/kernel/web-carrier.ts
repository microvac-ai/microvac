import { Context, Service } from "@deepseek-ai/cordis";
import type { ClientModuleRegistry } from "@deepseek-ai/dsh-client-modules";

/**
 * Web carrier: the kernel's `webServer` service. Client plugins (through
 * `dsh-client-modules`) register the routes that serve their browser bundles
 * and contribute rows to the HTML shell; the legacy Express app forwards
 * requests and HTML to the running carrier.
 */

export type IndexInjectionPlacement = "head" | "body";

/** One row a plugin adds to the HTML shell (same shape as DSH's host web server). */
export type IndexInjection =
  | { kind: "global"; name: string; value: unknown }
  | { kind: "script"; placement: IndexInjectionPlacement; text: string }
  | { kind: "script-src"; placement: IndexInjectionPlacement; src: string }
  | { kind: "script-preload"; src: string }
  | { kind: "style"; text: string }
  | { kind: "html"; placement: IndexInjectionPlacement; html: string };

/** Who the HTML shell is rendered for. Only an `owner` principal receives synced plugin config values. */
export interface IndexInjectionPeer {
  principal?: { kind: string };
}

export interface WebRoute {
  kind: "prefix";
  /** Path prefix, e.g. `/plugins`; matches the path itself and everything below it. */
  path: string;
  /** Every carrier route is public: it serves code, never company data. */
  auth: "anonymous";
  resource: (request: Request) => Response | Promise<Response>;
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    webServer: WebCarrier;
  }
  interface Events {
    "webserver/index-inject"(table: IndexInjection[], peer: IndexInjectionPeer): void;
  }
}

/**
 * The shell is public (it renders the login page too), so by default it is
 * rendered for a non-owner peer: plugins receive their config defaults, never
 * the values configured in `microvac.yml`.
 */
const SHELL_PEER: IndexInjectionPeer = { principal: { kind: "anonymous" } };
const OWNER_PEER: IndexInjectionPeer = { principal: { kind: "owner" } };

/**
 * The peer a request's HTML shell is rendered for. A signed-in board user is
 * a user of the whole instance, so it is the owner and its page receives the
 * synced config values (`dsh-client-modules` still strips `secret` fields);
 * agents and anonymous visitors receive the defaults.
 */
export function shellPeer(actor: { type: string } | undefined): IndexInjectionPeer {
  return actor?.type === "board" ? OWNER_PEER : SHELL_PEER;
}

let activeCarrier: WebCarrier | null = null;

export class WebCarrier extends Service {
  private readonly routes: WebRoute[] = [];
  private registry: ClientModuleRegistry | undefined;

  constructor(ctx: Context) {
    super(ctx, "webServer");
    ctx.inject(["clientModules"], (scope) => {
      const registry = scope.clientModules;
      this.registry = registry;
      scope.effect(() => () => {
        if (this.registry === registry) this.registry = undefined;
      }, "microvac/client-graph-registry");
    });
    ctx.effect(() => {
      activeCarrier = this;
      return () => {
        if (activeCarrier === this) activeCarrier = null;
        this.routes.length = 0;
      };
    }, "microvac/web-carrier");
  }

  /** Adds a route owned by the calling plugin; returns a function that removes it. */
  register(route: WebRoute): () => void {
    const dispose = this.ctx.effect(() => {
      this.routes.push(route);
      return () => {
        const index = this.routes.indexOf(route);
        if (index >= 0) this.routes.splice(index, 1);
      };
    }, `web-carrier ${route.path}`);
    return () => void dispose();
  }

  /** Response of the route owning the request, or undefined when none does (or it answers 404). */
  async fetch(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    const route = this.routes.find((candidate) => pathname === candidate.path || pathname.startsWith(`${candidate.path}/`));
    if (!route) return undefined;
    const response = await route.resource(request);
    return response.status === 404 ? undefined : response;
  }

  /** Subscribe to changes only while the registry is available. */
  subscribeGraphChanges(listener: () => void): (() => void) | undefined {
    return this.registry?.onGraphChanged(listener);
  }

  /** Rows the running plugins contribute to the HTML shell, in contribution order. */
  injections(peer: IndexInjectionPeer = SHELL_PEER): IndexInjection[] {
    const table: IndexInjection[] = [];
    this.ctx.emit("webserver/index-inject", table, peer);
    return table;
  }
}

/** Subscribe to payload-free graph invalidations; unavailable until the registry is running. */
export function subscribeClientGraphChanges(listener: () => void): (() => void) | undefined {
  return activeCarrier?.subscribeGraphChanges(listener);
}

/** Reads the same serialized graph the shell gives this actor; no kernel returns undefined. */
export function clientGraphForActor(actor: { type: string } | undefined): unknown | undefined {
  if (!activeCarrier) return undefined;
  const rows = activeCarrier.injections(shellPeer(actor));
  const row = rows.findLast((item) => item.kind === "global" && item.name === "__DSH_BOOT__");
  if (!row || row.kind !== "global" || row.value === undefined) return undefined;
  return JSON.parse(JSON.stringify(row.value)) as unknown;
}

/** Routes a request through the running carrier; undefined when no kernel runs or no route owns it. */
export function webCarrierFetch(request: Request): Promise<Response | undefined> {
  return activeCarrier ? activeCarrier.fetch(request) : Promise.resolve(undefined);
}

const SITE_ROOT = "http://site.invalid";

/**
 * A source as an attribute value. Bundle URLs are relative to the site root (the SPA's deep routes
 * must not re-base them), and the WHATWG URL serializer percent-encodes `"`, `<` and `>`, so the
 * value cannot leave its double-quoted attribute.
 */
function sourceAttribute(src: string): string {
  const absolute = /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(src);
  const url = new URL(absolute ? src : `/${src}`, SITE_ROOT);
  if (url.origin === SITE_ROOT) return url.pathname + url.search + url.hash;
  return src.startsWith("//") ? url.href.slice(url.protocol.length) : url.href;
}

function scriptJson(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value).replaceAll("<", "\\u003c");
}

/** Renders rows to markup for the end of `<head>` and the end of `<body>`. */
export function renderIndexInjections(rows: readonly IndexInjection[]): { head: string; body: string } {
  let head = "";
  let body = "";
  for (const row of rows) {
    let placement: IndexInjectionPlacement = "head";
    let markup: string;
    switch (row.kind) {
      case "global":
        markup = `<script>globalThis[${scriptJson(row.name)}] = ${scriptJson(row.value)}</script>`;
        break;
      case "script":
        placement = row.placement;
        markup = `<script>${row.text}</script>`;
        break;
      case "script-src":
        placement = row.placement;
        markup = `<script src="${sourceAttribute(row.src)}"></script>`;
        break;
      case "script-preload":
        markup = `<link rel="preload" as="script" href="${sourceAttribute(row.src)}">`;
        break;
      case "style":
        markup = `<style>${row.text}</style>`;
        break;
      case "html":
        placement = row.placement;
        markup = row.html;
        break;
    }
    if (placement === "head") head += markup;
    else body += markup;
  }
  return { head, body };
}

function insertBefore(html: string, tag: string, markup: string): string {
  if (!markup) return html;
  const index = html.lastIndexOf(tag);
  return index < 0 ? html + markup : html.slice(0, index) + markup + html.slice(index);
}

/**
 * Adds the running plugins' rows to the HTML shell. Head rows go before
 * `</head>`, so they run before the deferred application module script.
 * Returns `html` unchanged when no kernel runs.
 */
export function injectKernelHtml(html: string, peer: IndexInjectionPeer = SHELL_PEER): string {
  if (!activeCarrier) return html;
  const { head, body } = renderIndexInjections(activeCarrier.injections(peer));
  return insertBefore(insertBefore(html, "</head>", head), "</body>", body);
}
