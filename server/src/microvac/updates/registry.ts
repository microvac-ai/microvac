// Microvac core updates (ADR 0012): the newest published version of a channel,
// and its release notes.

import { compareMicrovacVersions, type MicrovacUpdateChannel } from "@paperclipai/shared";

const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const DEFAULT_RELEASES_REPO = "microvac-ai/microvac";
const CLI_PACKAGE = "@microvac/cli";
const SERVER_PACKAGE = "@microvac/server";
const REQUEST_TIMEOUT_MS = 20_000;

/** npm dist-tag of each channel. */
export const DIST_TAG_OF_CHANNEL: Record<MicrovacUpdateChannel, string> = { stable: "latest", beta: "beta" };

export interface PublishedVersion {
  version: string;
  /**
   * False while the server package of that version is not yet downloadable:
   * npm moves the dist-tag of the CLI minutes before the large server tarball
   * resolves, and installing it then fails.
   */
  installable: boolean;
  /**
   * A newer version of the channel whose server package is not downloadable
   * yet. `version` is then the newest version that already is, so the instance
   * keeps an update on offer instead of none.
   */
  pendingVersion?: string;
}

export interface ReleaseNotes {
  body: string | null;
  url: string | null;
}

export interface UpdateRegistry {
  latest(channel: MicrovacUpdateChannel): Promise<PublishedVersion | null>;
  releaseNotes(version: string): Promise<ReleaseNotes>;
}

type Fetch = typeof fetch;

function packageUrl(registry: string, name: string): string {
  return `${registry.replace(/\/+$/, "")}/${name.replace("/", "%2f")}`;
}

/**
 * The version a channel offers. Beta also follows stable: right after a stable
 * release, `beta` still names the last rc, which is older than that release.
 */
function newestOfChannel(distTags: Record<string, string>, channel: MicrovacUpdateChannel): string | null {
  const own = distTags[DIST_TAG_OF_CHANNEL[channel]] ?? null;
  if (channel !== "beta") return own;
  const stable = distTags[DIST_TAG_OF_CHANNEL.stable] ?? null;
  if (!own || !stable) return own ?? stable;
  return compareMicrovacVersions(stable, own) > 0 ? stable : own;
}

/** At most this many older versions are probed for a downloadable server package. */
const MAX_FALLBACK_PROBES = 3;

/** Older versions the channel may fall back to, newest first. Stable never takes a prerelease. */
function fallbackCandidates(versions: string[], newest: string, channel: MicrovacUpdateChannel): string[] {
  return versions
    .filter((version) => compareMicrovacVersions(version, newest) < 0)
    .filter((version) => channel !== "stable" || !version.includes("-"))
    .sort((left, right) => compareMicrovacVersions(right, left))
    .slice(0, MAX_FALLBACK_PROBES);
}

/**
 * Reads the public registry and GitHub releases. `MICROVAC_NPM_REGISTRY` and
 * `MICROVAC_RELEASES_REPO` point a deployment at its own mirror or fork.
 */
export function createUpdateRegistry(options: { fetch?: Fetch; env?: NodeJS.ProcessEnv } = {}): UpdateRegistry {
  const doFetch = options.fetch ?? fetch;
  const env = options.env ?? process.env;
  const registry = env.MICROVAC_NPM_REGISTRY?.trim() || DEFAULT_REGISTRY;
  const repo = env.MICROVAC_RELEASES_REPO?.trim() || DEFAULT_RELEASES_REPO;
  const get = (url: string, headers: Record<string, string> = {}) =>
    doFetch(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

  return {
    async latest(channel) {
      const response = await get(packageUrl(registry, CLI_PACKAGE), { accept: "application/vnd.npm.install-v1+json" });
      if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${CLI_PACKAGE}`);
      const body = (await response.json()) as { "dist-tags"?: Record<string, string>; versions?: Record<string, unknown> };
      const version = newestOfChannel(body["dist-tags"] ?? {}, channel);
      if (!version) return null;
      const serverResolves = async (candidate: string) =>
        (await get(`${packageUrl(registry, SERVER_PACKAGE)}/${encodeURIComponent(candidate)}`)).ok;
      if (await serverResolves(version)) return { version, installable: true };
      // npm moves the CLI dist-tag ~15-20 min before the server tarball resolves:
      // keep offering the newest version that is already downloadable meanwhile.
      for (const candidate of fallbackCandidates(Object.keys(body.versions ?? {}), version, channel)) {
        if (await serverResolves(candidate)) return { version: candidate, installable: true, pendingVersion: version };
      }
      return { version, installable: false };
    },
    async releaseNotes(version) {
      const tag = `microvac-v${encodeURIComponent(version)}`;
      // The anonymous GitHub API allows 60 requests an hour per address, shared
      // with every other tool on the host. When it refuses, the page link still
      // works; the next check fetches the notes again.
      const fallback = { body: null, url: `https://github.com/${repo}/releases/tag/${tag}` };
      try {
        const response = await get(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, {
          accept: "application/vnd.github+json",
        });
        if (response.status === 404) return { body: null, url: null };
        if (!response.ok) return fallback;
        const release = (await response.json()) as { body?: unknown; html_url?: unknown };
        return {
          body: typeof release.body === "string" && release.body.trim() ? release.body : null,
          url: typeof release.html_url === "string" ? release.html_url : null,
        };
      } catch {
        return fallback;
      }
    },
  };
}
