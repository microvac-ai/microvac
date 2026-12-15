import { promises as fs, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

function resolveNativePackageName(): string | null {
  if (process.platform !== "linux") return null;

  switch (process.arch) {
    case "arm64":
      return "linux-arm64";
    case "arm":
      return "linux-arm";
    case "ia32":
      return "linux-ia32";
    case "ppc64":
      return "linux-ppc64";
    case "x64":
      return "linux-x64";
    default:
      return null;
  }
}

async function pathExists(value: string): Promise<boolean> {
  try {
    await fs.stat(value);
    return true;
  } catch {
    return false;
  }
}

function resolveEmbeddedPostgresPackageRoot(): string | null {
  try {
    const entry = require.resolve("embedded-postgres");
    return path.dirname(path.dirname(entry));
  } catch {
    return null;
  }
}

function prependPathEnv(name: string, value: string): void {
  const current = process.env[name] ?? "";
  const parts = current.split(path.delimiter).filter(Boolean);
  if (parts.includes(value)) return;
  process.env[name] = [value, ...parts].join(path.delimiter);
}

export async function ensureLinuxSharedLibraryAliases(libDir: string): Promise<string[]> {
  const entries = await fs.readdir(libDir, { withFileTypes: true });
  const created: string[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = entry.name.match(/^(lib.+\.so\.\d+)\.\d+(?:\.\d+)?$/);
    if (!match) continue;

    const aliasName = match[1];
    const aliasPath = path.join(libDir, aliasName);
    try {
      await fs.symlink(entry.name, aliasPath);
      created.push(aliasPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
  }

  return created;
}

function resolveNativeRoot(): string | null {
  const nativePackageName = resolveNativePackageName();
  const packageRoot = resolveEmbeddedPostgresPackageRoot();
  if (!nativePackageName || !packageRoot) return packageRoot;
  return path.resolve(packageRoot, "..", "@embedded-postgres", nativePackageName);
}

export async function prepareEmbeddedPostgresNativeRuntime(): Promise<void> {
  const nativeRoot = resolveNativeRoot();
  if (!nativeRoot) return;

  const libDir = path.join(nativeRoot, "native", "lib");
  if (!(await pathExists(libDir))) return;

  prependPathEnv("LD_LIBRARY_PATH", libDir);
  await ensureLinuxSharedLibraryAliases(libDir);
}

/**
 * Identifies the on-disk directory that provides the embedded PostgreSQL
 * binaries (server executable and loadable modules such as `plpgsql`) for
 * this process. It lives inside this install's payload, so a different
 * install (or one whose payload has since been pruned) resolves to a
 * different, non-existent path. Returns `null` when the identity cannot be
 * determined (unsupported platform); callers must then skip staleness
 * checks rather than treat that as a mismatch.
 */
export function resolveEmbeddedPostgresBinaryRoot(): string | null {
  const nativeRoot = resolveNativeRoot();
  if (!nativeRoot) return null;
  try {
    return realpathSync(nativeRoot);
  } catch {
    return nativeRoot;
  }
}
