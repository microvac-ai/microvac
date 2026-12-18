/**
 * Parses the Host's `__DSH_BOOT__` graph back out of a freshly fetched HTML
 * shell. Pinned to `renderIndexInjections`'s own output shape
 * (`server/src/microvac/kernel/web-carrier.ts`): a `global` row renders as
 * `<script>globalThis[<json-name>] = <json-value></script>`, with `<` always
 * escaped to `\u003c` inside the JSON (`scriptJson`), so the JSON text itself
 * never contains a literal `</script>` to stop the match early.
 */

const BOOT_GLOBAL_NAME = "__DSH_BOOT__";

const GLOBAL_ASSIGNMENT = /<script>globalThis\[("(?:[^"\\]|\\.)*")\]\s*=\s*([\s\S]*?)<\/script>/g;

/**
 * Returns the decoded graph, or undefined when the shell carries no kernel
 * (signed out, or a page not served by a server kernel) or `undefined` itself.
 */
export function parseBootGraph(html: string): unknown {
  for (const match of html.matchAll(GLOBAL_ASSIGNMENT)) {
    const rawName = match[1];
    const rawValue = match[2];
    if (rawName === undefined || rawValue === undefined) continue;
    let name: unknown;
    try {
      name = JSON.parse(rawName);
    } catch {
      continue;
    }
    if (name !== BOOT_GLOBAL_NAME) continue;
    if (rawValue === "undefined") return undefined;
    try {
      return JSON.parse(rawValue) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
