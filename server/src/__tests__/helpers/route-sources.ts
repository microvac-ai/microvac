import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROUTES_DIR = fileURLToPath(new URL("../../routes", import.meta.url));

/** The route files, with the ones in subfolders, as paths relative to the routes folder. */
export function listRouteFiles() {
  return readdirSync(ROUTES_DIR, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .sort();
}

/** The text of `issues.ts` and of all the modules in `routes/issues/`. */
export function readIssueRouteSources() {
  return listRouteFiles()
    .filter((file) => file === "issues.ts" || file.startsWith("issues/"))
    .map((file) => readFileSync(path.join(ROUTES_DIR, file), "utf8"))
    .join("\n");
}
