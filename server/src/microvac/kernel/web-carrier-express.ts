import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from "express";
import { webCarrierFetch } from "./web-carrier.js";

const PLUGINS_PREFIX = "/plugins";

function ownsPath(pathname: string): boolean {
  return pathname === PLUGINS_PREFIX || pathname.startsWith(`${PLUGINS_PREFIX}/`);
}

function toFetchRequest(req: ExpressRequest): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return new Request(new URL(req.originalUrl, `${req.protocol}://${req.get("host") ?? "localhost"}`), {
    method: req.method,
    headers,
  });
}

/**
 * Express side of the web carrier: `/plugins` belongs to the kernel. GET and
 * HEAD requests are answered by the running carrier's routes; anything the
 * carrier does not serve answers 404 so the SPA shell never stands in for a
 * missing client bundle.
 */
export function webCarrierMiddleware() {
  return async (req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
    if (!ownsPath(req.path) || (req.method !== "GET" && req.method !== "HEAD")) {
      next();
      return;
    }
    try {
      const response = await webCarrierFetch(toFetchRequest(req));
      if (!response) {
        res.status(404).end();
        return;
      }
      res.status(response.status);
      response.headers.forEach((value, name) => res.setHeader(name, value));
      if (!response.body || req.method === "HEAD") {
        res.end();
        return;
      }
      Readable.fromWeb(response.body as NodeReadableStream).on("error", next).pipe(res);
    } catch (error) {
      next(error);
    }
  };
}
