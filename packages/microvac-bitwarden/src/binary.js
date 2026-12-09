// @ts-check
/**
 * Finds the `bw` binary: the configured path, then `bw` on the PATH, then
 * the pinned official release, downloaded once into the plugin's data
 * directory and checked against its SHA-256. `bw` is never an npm
 * dependency.
 */
import { createHash } from "node:crypto";
import { access, chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

/** The pinned release (GitHub `bitwarden/clients`, OSS build). Digests are the ones GitHub publishes for the assets. */
export const PINNED_BW = {
  version: "2026.11.1",
  assets: {
    x64: {
      url: "https://github.com/bitwarden/clients/releases/download/cli-v2026.11.1/bw-oss-linux-2026.11.1.zip",
      sha256: "242d77fa741230cbc2f4972eecfc709c73e431cb46adfbd6dade1f367e5a5262",
    },
    arm64: {
      url: "https://github.com/bitwarden/clients/releases/download/cli-v2026.11.1/bw-oss-linux-arm64-2026.11.1.zip",
      sha256: "02682ca2198ebe10072e33e27964bf33a964c53910657a568ebcf419c3800f3f",
    },
  },
};

/** @param {string} file */
async function isExecutable(file) {
  try {
    await access(file, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** @param {string | undefined} pathVariable */
export async function findOnPath(pathVariable = process.env.PATH) {
  for (const dir of (pathVariable ?? "").split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, "bw");
    if (await isExecutable(candidate)) return candidate;
  }
  return null;
}

/**
 * Reads one file out of a zip archive (stored or deflated), through the
 * central directory so data descriptors do not matter.
 * @param {Buffer} zip
 * @param {string} entryName
 */
export function extractZipEntry(zip, entryName) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("Not a zip archive");
  const entries = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);
  for (let index = 0; index < entries; index += 1) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) throw new Error("Corrupt zip central directory");
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    if (name === entryName) {
      const localNameLength = zip.readUInt16LE(localOffset + 26);
      const localExtraLength = zip.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const data = zip.subarray(start, start + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`Unsupported zip compression method ${method}`);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${entryName} is not in the archive`);
}

/**
 * @param {{
 *   configuredPath?: string | null,
 *   download?: boolean,
 *   binDir: string,
 *   fetchImpl?: typeof fetch,
 *   arch?: string,
 *   pathVariable?: string,
 * }} options
 * @returns {() => Promise<string>} resolves the binary once, then reuses it
 */
export function createBinaryResolver(options) {
  /** @type {Promise<string> | null} */
  let resolved = null;
  const resolve = async () => {
    if (options.configuredPath) {
      if (!(await isExecutable(options.configuredPath))) throw new Error(`bw is not executable at ${options.configuredPath}`);
      return options.configuredPath;
    }
    const onPath = await findOnPath(options.pathVariable);
    if (onPath) return onPath;
    if (options.download === false) throw new Error("bw is not on the PATH and the download of the pinned release is disabled");
    return downloadPinned(options);
  };
  return () => {
    resolved ??= resolve().catch((error) => {
      resolved = null;
      throw error;
    });
    return resolved;
  };
}

/** @param {{ binDir: string, fetchImpl?: typeof fetch, arch?: string }} options */
async function downloadPinned({ binDir, fetchImpl = fetch, arch = process.arch }) {
  const asset = arch === "arm64" ? PINNED_BW.assets.arm64 : PINNED_BW.assets.x64;
  const target = path.join(binDir, `bw-${PINNED_BW.version}`);
  if (await isExecutable(target)) return target;
  const response = await fetchImpl(asset.url);
  if (!response.ok) throw new Error(`Download of bw ${PINNED_BW.version} failed: HTTP ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(zip).digest("hex");
  if (digest !== asset.sha256) throw new Error(`bw ${PINNED_BW.version} archive has an unexpected SHA-256`);
  await mkdir(binDir, { recursive: true });
  const partial = `${target}.partial`;
  await writeFile(partial, extractZipEntry(zip, "bw"), { mode: 0o700 });
  await chmod(partial, 0o700);
  await rename(partial, target);
  return target;
}

/** @param {string} file */
export async function sha256File(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}
