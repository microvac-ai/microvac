// Watch plan `npm_version` check helpers (ADR 0037 / MON-1786): read a
// package's dist-tag version from the public npm registry, then resolve the
// semantic-release git tag (`<tagPrefix><version>`) to its commit so the
// decider can check it contains the merge SHA an earlier check verified
// (grill-notes-watch-plan.md, "settled by me" and round 3).

import { createGitHubJsonGetter, gitHubRepoApiPath, type GitHubFetchFailure, type PrCiFetch } from "@microvac/plugin-pr-ci-monitor";

export type NpmFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type NpmDistTagResult =
  | { ok: true; version: string }
  | { ok: false; reason: "dist_tag_not_found" | "npm_unreachable" | "npm_error" };

/** `registry`: the npm registry base URL (default `https://registry.npmjs.org`). */
export async function fetchNpmDistTagVersion(input: {
  packageName: string;
  distTag: string;
  registry?: string;
  fetch?: NpmFetch;
  timeoutMs?: number;
}): Promise<NpmDistTagResult> {
  const doFetch: NpmFetch = input.fetch ?? ((url, init) => fetch(url, init));
  const registry = (input.registry ?? "https://registry.npmjs.org").replace(/\/+$/, "");
  const packagePath = input.packageName.replace("/", "%2f");
  let response: Response;
  try {
    response = await doFetch(`${registry}/${packagePath}`, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    });
  } catch {
    return { ok: false, reason: "npm_unreachable" };
  }
  if (!response.ok) return { ok: false, reason: response.status === 404 ? "dist_tag_not_found" : "npm_error" };
  let body: { "dist-tags"?: Record<string, unknown> };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    return { ok: false, reason: "npm_error" };
  }
  const version = body["dist-tags"]?.[input.distTag];
  if (typeof version !== "string" || !version) return { ok: false, reason: "dist_tag_not_found" };
  return { ok: true, version };
}

export type GitTagCommitResult = { ok: true; sha: string } | GitHubFetchFailure;

/**
 * Resolves a git tag name to the commit SHA it points at
 * (`GET /repos/{o}/{r}/git/ref/tags/{tag}`), dereferencing one annotated-tag
 * object (`GET /repos/{o}/{r}/git/tags/{sha}`) when the ref does not point
 * directly at a commit.
 */
export async function resolveGitTagCommit(input: {
  ref: { owner: string; repo: string };
  tag: string;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<GitTagCommitResult> {
  const getJson = createGitHubJsonGetter({
    token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs, userAgent: "microvac-watch-plan",
  });
  const tagRef = await getJson<{ object?: { sha?: unknown; type?: unknown } }>(
    `${gitHubRepoApiPath(input.ref)}/git/ref/tags/${encodeURIComponent(input.tag)}`,
  );
  if (!tagRef.ok) return tagRef;
  const object = tagRef.body.object;
  const sha = typeof object?.sha === "string" ? object.sha : null;
  if (!sha) return { ok: false, reason: "github_error" };
  if (object?.type !== "tag") return { ok: true, sha };

  // Annotated tag: one more call to dereference it to the commit it tags.
  const annotated = await getJson<{ object?: { sha?: unknown } }>(`${gitHubRepoApiPath(input.ref)}/git/tags/${sha}`);
  if (!annotated.ok) return annotated;
  const commitSha = typeof annotated.body.object?.sha === "string" ? annotated.body.object.sha : null;
  if (!commitSha) return { ok: false, reason: "github_error" };
  return { ok: true, sha: commitSha };
}
