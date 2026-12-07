import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractZipEntry } from "../src/binary.js";
import * as plugin from "../src/index.js";

/** A one-file zip archive (deflated), as the bw release ships. */
function zipOf(name: string, content: Buffer) {
  const data = deflateRawSync(content);
  const nameBytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  const centralOffset = local.length + nameBytes.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([local, nameBytes, data, central, nameBytes, end]);
}

describe("extractZipEntry", () => {
  it("reads the bw binary out of a release archive", () => {
    const content = Buffer.from("#!/bin/sh\necho bw\n");
    expect(extractZipEntry(zipOf("bw", content), "bw").equals(content)).toBe(true);
    expect(() => extractZipEntry(zipOf("other", content), "bw")).toThrow(/not in the archive/);
  });
});

describe("binary resolver", async () => {
  const { createBinaryResolver, PINNED_BW } = await import("../src/binary.js");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");

  it("downloads the pinned release only when its SHA-256 matches", async () => {
    const binDir = mkdtempSync(path.join(tmpdir(), "microvac-bw-bin-"));
    const archive = zipOf("bw", Buffer.from("#!/bin/sh\n"));
    const resolve = createBinaryResolver({
      binDir,
      pathVariable: "",
      arch: "x64",
      fetchImpl: (async () => new Response(archive)) as never,
    });
    await expect(resolve()).rejects.toThrow(/unexpected SHA-256/);
    expect(createHash("sha256").update(archive).digest("hex")).not.toBe(PINNED_BW.assets.x64.sha256);
  });

  it("refuses to download when the download is disabled", async () => {
    const resolve = createBinaryResolver({ binDir: "/nonexistent", pathVariable: "", download: false });
    await expect(resolve()).rejects.toThrow(/download of the pinned release is disabled/);
  });
});

describe("plugin entry", () => {
  it("provides the provider through the secretProviders service, and removes it on stop", () => {
    const provided: unknown[] = [];
    let stop: (() => void) | null = null;
    const ctx = {
      secretProviders: {
        provide(provider: unknown) {
          provided.push(provider);
          return () => provided.splice(provided.indexOf(provider), 1);
        },
        host: { dataDir: () => "/tmp/microvac-bw-test", readCredential: async () => "", writeCredential: async () => "" },
        errors: { SecretProviderClientError: Error, SealedVaultError: Error },
      },
      effect(start: () => () => void) {
        stop = start();
      },
    };
    plugin.apply(ctx as never);
    expect(plugin.inject).toEqual(["secretProviders"]);
    expect(provided).toHaveLength(1);
    expect((provided[0] as { id: string }).id).toBe("bitwarden_password_manager");
    stop!();
    expect(provided).toHaveLength(0);
  });
});
