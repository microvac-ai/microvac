import os from "node:os";
import path from "node:path";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { expect, test } from "vitest";

import { testEnvironment } from "./test.js";

// The harness verification fails on any warning: an explicit provider that differs
// from the default Hermes profile is intentional (the run uses it), not a warning.
test("an explicit provider differing from ~/.hermes/config.yaml does not warn", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "hermes-provider-"));
  const cliPath = path.join(home, "fake-hermes");
  const originalHome = process.env.HOME;
  try {
    await mkdir(path.join(home, ".hermes"));
    await writeFile(path.join(home, ".hermes", "config.yaml"), "model:\n  default: claude-opus-5-5\n  provider: anthropic\n", "utf8");
    await writeFile(cliPath, "#!/bin/sh\necho fake-hermes 1.2.3\n", "utf8");
    await chmod(cliPath, 0o755);
    process.env.HOME = home;

    const result = await testEnvironment({
      companyId: "company-test",
      adapterType: "hermes_local",
      config: { command: cliPath, model: "gpt-6.1-terra", provider: "openai-codex", env: { OPENAI_API_KEY: "sk-test" } },
    });

    const mismatch = result.checks.find((check) => check.code === "hermes_provider_mismatch");
    expect(mismatch?.level).toBe("info");
    expect(result.checks.filter((check) => check.level === "warn")).toEqual([]);
    expect(result.status).toBe("pass");
  } finally {
    process.env.HOME = originalHome;
    await rm(home, { recursive: true, force: true });
  }
});
