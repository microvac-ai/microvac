import fs from "node:fs";
import path from "node:path";
import { applyUiBranding } from "./ui-branding.js";
import { injectKernelHtml } from "./microvac/kernel/web-carrier.js";

export function readBrandedStaticIndexHtml(uiDist: string): string {
  return injectKernelHtml(applyUiBranding(fs.readFileSync(path.join(uiDist, "index.html"), "utf-8")));
}
