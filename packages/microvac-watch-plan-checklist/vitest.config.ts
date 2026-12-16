import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@microvac/ui": fileURLToPath(new URL("./test/fake-ui.tsx", import.meta.url)),
    },
  },
});
