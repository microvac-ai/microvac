import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { doctor } from "../commands/doctor.js";
import { writeConfig } from "../config/store.js";
import type { PaperclipConfig } from "../config/schema.js";
import { MANAGED_STORE_MARKER } from "../install-store.js";

const ORIGINAL_ENV = { ...process.env };
const cleanupDirectories: string[] = [];

async function availablePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as net.AddressInfo;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

function createTempConfig(serverPort: number): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-doctor-"));
  const configPath = path.join(root, ".paperclip", "config.json");
  const runtimeRoot = path.join(root, "runtime");

  const config: PaperclipConfig = {
    $meta: {
      version: 1,
      updatedAt: "2026-03-10T00:00:00.000Z",
      source: "configure",
    },
    database: {
      mode: "embedded-postgres",
      embeddedPostgresDataDir: path.join(runtimeRoot, "db"),
      embeddedPostgresPort: 55432,
      backup: {
        enabled: true,
        intervalMinutes: 60,
        retentionDays: 30,
        dir: path.join(runtimeRoot, "backups"),
      },
    },
    logging: {
      mode: "file",
      logDir: path.join(runtimeRoot, "logs"),
    },
    server: {
      deploymentMode: "local_trusted",
      exposure: "private",
      host: "127.0.0.1",
      port: serverPort,
      allowedHostnames: [],
      serveUi: true,
    },
    auth: {
      baseUrlMode: "auto",
      disableSignUp: false,
    },
    telemetry: {
      enabled: true,
    },
    storage: {
      provider: "local_disk",
      localDisk: {
        baseDir: path.join(runtimeRoot, "storage"),
      },
      s3: {
        bucket: "paperclip",
        region: "us-east-1",
        prefix: "",
        forcePathStyle: false,
      },
    },
    secrets: {
      provider: "local_encrypted",
      strictMode: false,
      localEncrypted: {
        keyFilePath: path.join(runtimeRoot, "secrets", "master.key"),
      },
    },
  };

  writeConfig(config, configPath);
  return configPath;
}

describe("doctor", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.PAPERCLIP_AGENT_JWT_SECRET;
    delete process.env.PAPERCLIP_SECRETS_MASTER_KEY;
    delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    // Isolate HOME/PAPERCLIP_HOME for every test: without this, managedInstallChecks()
    // (invoked by doctor() with no explicit paths) scans the real developer/runtime
    // machine's managed-install store. Leftover artifacts there without a manifest
    // make the "Managed install manifest" check fail regardless of what this test
    // configures (MON-2177/MON-2178).
    const syntheticHome = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-doctor-home-"));
    cleanupDirectories.push(syntheticHome);
    process.env.HOME = syntheticHome;
    process.env.PAPERCLIP_HOME = path.join(syntheticHome, ".paperclip");
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    while (cleanupDirectories.length > 0) {
      const dir = cleanupDirectories.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("re-runs repairable checks so repaired failures do not remain blocking", async () => {
    const configPath = createTempConfig(await availablePort());

    const summary = await doctor({
      config: configPath,
      repair: true,
      yes: true,
    });

    expect(summary.failed).toBe(0);
    expect(summary.warned).toBe(0);
    expect(process.env.PAPERCLIP_AGENT_JWT_SECRET).toBeTruthy();
  });

  it("surfaces a real managed-install failure without depending on machine state", async () => {
    // Reproduces the shard3-retry.log "Managed install manifest" failure (MON-2177)
    // in full isolation: managed-install artifacts exist (a marker file) but no
    // install manifest was ever written, which is the genuine production defect
    // the check exists to catch. This must fail regardless of whether the
    // runtime machine itself has a valid managed install.
    const cliRoot = path.join(process.env.PAPERCLIP_HOME!, "cli");
    fs.mkdirSync(cliRoot, { recursive: true });
    fs.writeFileSync(path.join(cliRoot, ".managed-install"), MANAGED_STORE_MARKER);

    const configPath = createTempConfig(await availablePort());

    const summary = await doctor({
      config: configPath,
      repair: true,
      yes: true,
    });

    expect(summary.failed).toBeGreaterThan(0);
  });
});
