import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The page provides Microvac UI at run time; tests give a fake with the same surface.
    alias: { "@microvac/ui": fileURLToPath(new URL("./test/fake-ui.tsx", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
