import { Context } from "@deepseek-ai/cordis";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { WebCarrier } from "./web-carrier.js";
import { webCarrierMiddleware } from "./web-carrier-express.js";

let root: Context | undefined;

afterEach(async () => {
  await root?.fiber.dispose();
  root = undefined;
});

function app() {
  const server = express();
  server.use(webCarrierMiddleware());
  server.get(/.*/, (_req, res) => void res.type("html").send("<html>spa</html>"));
  return server;
}

describe("webCarrierMiddleware", () => {
  it("answers /plugins requests from the running carrier, with status, headers and body", async () => {
    root = new Context();
    await root.plugin(WebCarrier);
    root.webServer.register({
      kind: "prefix",
      path: "/plugins",
      auth: "anonymous",
      resource: (req) =>
        new Response(`bundle ${new URL(req.url).search}`, {
          status: 200,
          headers: { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable" },
        }),
    });
    const response = await request(app()).get("/plugins/??a.js&rev=1");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/javascript");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(response.text).toBe("bundle ??a.js&rev=1");
  });

  it("answers 404 under /plugins instead of the SPA shell, and leaves other paths alone", async () => {
    const server = app();
    expect((await request(server).get("/plugins/missing.js")).status).toBe(404);
    expect((await request(server).get("/plugins")).status).toBe(404);
    expect((await request(server).get("/pluginsx")).text).toBe("<html>spa</html>");
    expect((await request(server).get("/MON/issues")).text).toBe("<html>spa</html>");
  });
});
