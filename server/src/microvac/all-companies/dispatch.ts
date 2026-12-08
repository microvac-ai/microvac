import { IncomingMessage } from "node:http";
import express, { type Request, type Router } from "express";
import { inject } from "light-my-request";
import { errorHandler } from "../../middleware/error-handler.js";

export interface InternalResponse {
  status: number;
  body: unknown;
}

export type InternalGet = (req: Request, path: string) => Promise<InternalResponse>;

/**
 * Reads an upstream API route as the requesting person (ADR 0026).
 *
 * The aggregate reads go through the per-company routes instead of their
 * services, so each read keeps the route's own company check, filters,
 * projection and privacy rules, and the upstream routes stay untouched. Same
 * approach as the public MCP dispatch.
 */
export function createInternalGet(api: Router): InternalGet {
  return async (outer, path) => {
    const app = express();
    const parentLocals = outer.app?.locals as Record<string, unknown> | undefined;
    if (parentLocals) {
      Object.defineProperty(app.locals, "paperclipDatabaseClosing", {
        get: () => parentLocals.paperclipDatabaseClosing === true,
      });
    }
    // light-my-request adapts the parent prototypes of app.request/response.
    // Clone Express's shared parents so injection cannot alter real HTTP traffic.
    for (const target of [app.request, app.response]) {
      const parent = Object.getPrototypeOf(target);
      Object.setPrototypeOf(target, Object.create(Object.getPrototypeOf(parent), Object.getOwnPropertyDescriptors(parent)));
    }
    app.use((req, _res, next) => {
      req.actor = outer.actor;
      next();
    });
    app.use("/api", api);
    app.use(errorHandler);
    const response = await inject(app, { method: "GET", url: "/api" + path, Request: IncomingMessage });
    let body: unknown = null;
    try {
      body = response.payload ? response.json() : null;
    } catch {
      body = null;
    }
    return { status: response.statusCode, body };
  };
}
