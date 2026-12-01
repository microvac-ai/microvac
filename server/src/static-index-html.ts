import fs from "node:fs";
import path from "node:path";
import { applyUiBranding } from "./ui-branding.js";
import { injectKernelHtml, type IndexInjectionPeer } from "./microvac/kernel/web-carrier.js";

export function readBrandedStaticIndexHtml(uiDist: string, peer?: IndexInjectionPeer): string {
  return injectKernelHtml(applyUiBranding(fs.readFileSync(path.join(uiDist, "index.html"), "utf-8")), peer);
}
