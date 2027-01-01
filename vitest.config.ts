import { configDefaults, defineConfig } from "vitest/config";
import { retryReporterEnabled } from "./scripts/ci/vitest-retry.mjs";
import { stalledFileReporterEnabled } from "./scripts/ci/stalled-file-reporter.mjs";

export default defineConfig({
  test: {
    reporters: [...configDefaults.reporters,
      ...(process.env.GITHUB_ACTIONS === "true"
        ? ["./scripts/ci/test-timing-reporter.mjs", "./scripts/ci/oversized-test-files.mjs"] : []),
      ...(process.env.PAPERCLIP_CI_PROFILE === "true" ? ["./scripts/ci-profile/vitest-reporter.mjs"] : []),
      // PR lanes pass --retry from scripts/run-vitest-stable.mjs; see scripts/ci/vitest-retry.mjs.
      ...(retryReporterEnabled() ? ["./scripts/ci/retry-reporter.mjs"] : []),
      // Fails a CI run whose file stops making progress, naming the file; see the reporter.
      ...(stalledFileReporterEnabled() ? ["./scripts/ci/stalled-file-reporter.mjs"] : [])],
    projects: [
      "packages/shared",
      "packages/skills-catalog",
      "packages/db",
      "packages/adapter-utils",
      "packages/adapters/claude-local",
      "packages/adapters/codex-local",
      "packages/adapters/cursor-cloud",
      "packages/adapters/cursor-local",
      "packages/adapters/gemini-local",
      "packages/adapters/grok-local",
      "packages/adapters/hermes",
      "packages/adapters/kimi-local",
      "packages/adapters/openclaw-gateway",
      "packages/adapters/opencode-local",
      "packages/adapters/pi-local",
      "packages/plugins/sdk",
      "packages/plugins/create-paperclip-plugin",
      "packages/plugins/sandbox-providers/daytona",
      "packages/microvac-issue-defaults",
      "packages/microvac-bottom-bar",
      "packages/microvac-decisions-classic",
      "packages/microvac-decisions-native",
      "packages/microvac-blocked",
      "packages/microvac-openui-cards",
      "packages/microvac-task-routing",
      "packages/microvac-wayfinder",
      "packages/microvac-sales",
      "packages/microvac-home-overview",
      "packages/microvac-pr-ci-monitor",
      "packages/microvac-watch-plan",
      "packages/microvac-bitwarden",
      "packages/microvac-secret-requests",
      "server",
      "ui",
      "cli",
    ],
  },
});
