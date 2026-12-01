import path from "node:path";
import type { Plugin } from "vite";
import { PRODUCT_NAME } from "./brand";
import { rebrandSource } from "./rebrand-source";

export type MicrovacBrandPluginOptions = {
  /** Absolute path of the UI source directory; only modules inside it are rebranded. */
  srcDir: string;
  /** Product name to show instead of "Paperclip". Defaults to {@link PRODUCT_NAME}. */
  brand?: string;
};

const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mjs)$/;
const TEST_FILE = /\.(?:test|spec)\.[^.]+$/;

/**
 * Vite plugin that rebrands user-facing text of the UI at build and dev time.
 * It runs before the React/TypeScript transforms, on original source only.
 * Vitest does not load it, so upstream tests keep asserting upstream text.
 */
export function microvacBrandPlugin({ srcDir, brand = PRODUCT_NAME }: MicrovacBrandPluginOptions): Plugin {
  const root = path.resolve(srcDir) + path.sep;
  return {
    name: "microvac-brand",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("?") || id.includes("\0")) return null;
      if (!id.startsWith(root) || id.includes(`${path.sep}node_modules${path.sep}`)) return null;
      if (!SOURCE_FILE.test(id) || TEST_FILE.test(id)) return null;
      const next = rebrandSource(code, id, brand);
      return next === code ? null : { code: next, map: null };
    },
  };
}
