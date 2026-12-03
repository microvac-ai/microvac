import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ecosystemFromPackage, type MicrovacPluginEcosystem } from "@paperclipai/shared";

/**
 * Installs a Cordis plugin package next to `microvac.yml`, where the kernel's
 * loader resolves the plugins the file lists (ADR 0003). Only an exact
 * version of a registry package is accepted; the integrity shown to the admin
 * at review time must still be the registry's at install time; npm install
 * scripts are skipped unless the instance allows them.
 */

/** npm package name, scoped or not (lowercase, as the registry requires for new packages). */
export const PLUGIN_PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** An exact semver version: no range, tag or URL. */
export const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const INSTALL_SCRIPT_NAMES = ["preinstall", "install", "postinstall", "prepare"] as const;
const COMMAND_TIMEOUT_MS = 5 * 60_000;

export type CommandRunner = (command: string, args: string[], options: { cwd: string }) => Promise<{ stdout: string }>;

export interface PluginPackageInfo {
  name: string;
  version: string;
  description: string | null;
  /** Registry integrity (`sha512-…`); the install is refused if it changes after review. */
  integrity: string;
  /** npm lifecycle scripts the package declares; they only run when the instance allows install scripts. */
  installScripts: string[];
  /** Ecosystem the package's `keywords` (or `dsh` field) place it in. */
  ecosystem: MicrovacPluginEcosystem;
  /** Registry URL of the version's attestations, when it was published with provenance. */
  attestationsUrl: string | null;
}

export class PluginInstallError extends Error {
  constructor(
    message: string,
    readonly code: "invalid_spec" | "not_found" | "integrity_mismatch" | "install_failed",
  ) {
    super(message);
    this.name = "PluginInstallError";
  }
}

export interface PluginInstallerOptions {
  /** Directory of `microvac.yml`; packages go to its `node_modules`. */
  dir: string;
  /** Runs npm install scripts when true; skipped (`--ignore-scripts`) otherwise. */
  allowInstallScripts?: boolean;
  run?: CommandRunner;
  npm?: string;
}

const execFileRunner: CommandRunner = (command, args, { cwd }) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, npm_config_yes: "false" } }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr) }));
      else resolve({ stdout: String(stdout) });
    });
  });

export function assertPluginSpec(name: string, version: string): void {
  if (!PLUGIN_PACKAGE_NAME_PATTERN.test(name) || name.length > 214) {
    throw new PluginInstallError(`"${name}" is not an npm package name`, "invalid_spec");
  }
  if (!EXACT_VERSION_PATTERN.test(version)) {
    throw new PluginInstallError(`"${version}" is not an exact version (no range, tag or URL)`, "invalid_spec");
  }
}

export function lastLine(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr ?? "";
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.at(-1) ?? (error instanceof Error ? error.message : String(error));
}

function attestationsUrlOf(value: unknown): string | null {
  const url = (value as { url?: unknown } | null)?.url;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

export class PluginInstaller {
  private readonly run: CommandRunner;
  private readonly npm: string;

  constructor(private readonly options: PluginInstallerOptions) {
    this.run = options.run ?? execFileRunner;
    this.npm = options.npm ?? "npm";
  }

  get allowInstallScripts(): boolean {
    return this.options.allowInstallScripts === true;
  }

  /** Registry metadata of `name@version`, for the admin to review before installing. */
  async inspect(name: string, version: string): Promise<PluginPackageInfo> {
    assertPluginSpec(name, version);
    let stdout: string;
    try {
      ({ stdout } = await this.run(this.npm, ["view", `${name}@${version}`, "name", "version", "description", "dist.integrity", "scripts", "keywords", "dsh", "dist.attestations", "--json"], { cwd: this.options.dir }));
    } catch (error) {
      throw new PluginInstallError(`${name}@${version} could not be read from the registry: ${lastLine(error)}`, "not_found");
    }
    const view = (stdout.trim() ? JSON.parse(stdout) : null) as Record<string, unknown> | null;
    if (!view || view.version !== version || typeof view["dist.integrity"] !== "string") {
      throw new PluginInstallError(`${name}@${version} is not published`, "not_found");
    }
    const scripts = (view.scripts ?? {}) as Record<string, unknown>;
    return {
      name,
      version,
      description: typeof view.description === "string" ? view.description : null,
      integrity: view["dist.integrity"] as string,
      installScripts: INSTALL_SCRIPT_NAMES.filter((script) => typeof scripts[script] === "string"),
      ecosystem: ecosystemFromPackage({ keywords: view.keywords, dsh: view.dsh }),
      attestationsUrl: attestationsUrlOf(view["dist.attestations"]),
    };
  }

  /** Installs `name@version` if the registry still serves `integrity` for it; pins the exact version. */
  async install(name: string, version: string, integrity: string): Promise<PluginPackageInfo> {
    const info = await this.inspect(name, version);
    if (info.integrity !== integrity) {
      throw new PluginInstallError(`${name}@${version} changed since it was reviewed (integrity differs)`, "integrity_mismatch");
    }
    await this.ensurePackageJson();
    await this.npmInstall(name, version);
    return info;
  }

  /**
   * Puts back `name@version` after a failed version change. The version was
   * installed before, so `package-lock.json` already pins its integrity.
   */
  async restore(name: string, version: string): Promise<void> {
    assertPluginSpec(name, version);
    await this.npmInstall(name, version);
  }

  /** Removes `name` from the config directory's `node_modules` and `package.json`. */
  async uninstall(name: string): Promise<void> {
    assertPluginSpec(name, "0.0.0");
    const args = ["uninstall", name, "--no-audit", "--no-fund"];
    if (!this.allowInstallScripts) args.push("--ignore-scripts");
    try {
      await this.run(this.npm, args, { cwd: this.options.dir });
    } catch (error) {
      throw new PluginInstallError(`npm could not uninstall ${name}: ${lastLine(error)}`, "install_failed");
    }
  }

  /** Version of `name` installed in the config directory, or null when it is not there. */
  async installedVersion(name: string): Promise<string | null> {
    const file = path.join(this.options.dir, "node_modules", ...name.split("/"), "package.json");
    const pkg = await readFile(file, "utf8").then((text) => JSON.parse(text) as { version?: unknown }, () => null);
    return typeof pkg?.version === "string" ? pkg.version : null;
  }

  private async npmInstall(name: string, version: string): Promise<void> {
    const args = ["install", `${name}@${version}`, "--save-exact", "--no-audit", "--no-fund", "--omit=dev"];
    if (!this.allowInstallScripts) args.push("--ignore-scripts");
    try {
      await this.run(this.npm, args, { cwd: this.options.dir });
    } catch (error) {
      throw new PluginInstallError(`npm could not install ${name}@${version}: ${lastLine(error)}`, "install_failed");
    }
  }

  /** The loader resolves plugins from the nearest `package.json` scope; the data directory gets its own. */
  private async ensurePackageJson(): Promise<void> {
    const file = path.join(this.options.dir, "package.json");
    const existing = await readFile(file, "utf8").catch(() => null);
    if (existing !== null) return;
    await mkdir(this.options.dir, { recursive: true });
    await writeFile(file, `${JSON.stringify({ name: "microvac-plugins", private: true, description: "Cordis plugins installed from the Microvac UI", dependencies: {} }, null, 2)}\n`);
  }
}
