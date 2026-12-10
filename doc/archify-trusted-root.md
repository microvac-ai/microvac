# Archify trusted repository root (MON-1485)

Core mechanism that lets Archify (see MON-1419) select and open, read-only,
the single repository root a company is explicitly authorized to use — without
any agent of that company being able to choose or change that root.

Module: `server/src/services/archify-trusted-root.ts`.

## Why this exists

`projectWorkspaces.cwd` (see `packages/shared/src/validators/project.ts:52`
and `server/src/routes/projects.ts:717`) is free text an agent can edit through
the normal project workspace API. Filtering that DB row by `companyId` proves
nothing about which physical directory it points at: an agent (or a bug) can
set `cwd` to any path, including another company's checkout, a symlink, or a
path that is swapped on disk after the row was read. Archify needs a root that
is trusted independently of that mutable, agent-writable row.

## The mechanism

Mirrors `doc/harness-availability.md`: Core owns the mechanism, the deployment
owns the policy.

- `PAPERCLIP_ARCHIFY_TRUSTED_ROOTS`: required. A JSON object mapping a
  company UUID to the absolute path of that company's trusted repository
  root, e.g. `{"11111111-1111-1111-1111-111111111111": "/srv/repos/acme"}`.
- `PAPERCLIP_ARCHIFY_TRUSTED_ROOT_BASE_DIR`: optional. An absolute path; when
  set, every configured root must canonicalize to that directory or a
  descendant of it, or it is dropped. Use this to confine all company roots
  under one operator-controlled parent directory as defense in depth.

Both variables are read once per process (cached, re-parsed only if the raw
string changes — tests call `resetArchifyTrustedRootsCacheForTests()` to force
a reparse). **No route, service, or CLI command in this codebase writes either
variable.** The only way to add, change, or remove a company's trusted root is
to edit the deployment's environment configuration and restart/redeploy — the
same action class already gated as a deployment-only change, never an
in-product agent action.

### Parse-time validation (on every (re)load)

An entry is dropped (with a warning, not a crash) if:
- the company key is not a UUID, or the path is empty or not absolute;
- the path does not resolve on disk, is not a directory once resolved
  (`fs.realpathSync` + `fs.statSync`);
- `PAPERCLIP_ARCHIFY_TRUSTED_ROOT_BASE_DIR` is set and the canonical path is
  outside it (catches a root only reachable through a symlink escaping the
  operator-approved base directory);
- the canonical path is already claimed by another company (no two companies
  may share one physical directory);
- the canonical path is nested inside, or contains, another company's
  canonical root (no cross-company overlap in the trust boundary).

A dropped entry behaves exactly like an unconfigured company: callers get
`no_trusted_root_configured`, never a partially-trusted fallback.

### Call-time (every resolution) re-verification

`resolveArchifyTrustedRoot(companyId)` never trusts the canonical path it
computed when the config was parsed. On every call it:
1. Re-resolves the configured path's `realpath` right now.
2. Confirms it still exists and is still a directory.
3. Confirms the freshly resolved canonical path is **identical** to the one
   recorded at load time — if a symlink was swapped after the process started
   (concurrent substitution / TOCTOU), this comparison fails and the call is
   refused with `root_substituted` instead of silently opening whatever the
   link now points at.

`assertPathWithinArchifyTrustedRoot(companyId, candidatePath)` additionally
resolves `candidatePath` with `realpath` and checks it is the root itself or a
descendant of it, so a symlink planted *inside* an otherwise-trusted root
cannot be used to read a file outside that root.

## Contract for callers (Takumi / Archify integration)

```ts
import {
  resolveArchifyTrustedRoot,
  assertPathWithinArchifyTrustedRoot,
} from "../services/archify-trusted-root.js";

const result = resolveArchifyTrustedRoot(companyId);
if (!result.ok) {
  // result.reason: "no_trusted_root_configured" | "root_missing"
  //              | "root_not_directory" | "root_substituted"
  // Refuse the request; do not fall back to projectWorkspaces.cwd.
}
// result.root is the canonical, read-only-safe directory for `companyId`.

const file = assertPathWithinArchifyTrustedRoot(companyId, candidateFilePath);
if (!file.ok) {
  // reason "path_escapes_root" also covers the two reasons above.
}
// file.path is safe to open read-only.
```

Guarantees:
- The resolved root is the one configured by the deployment for exactly that
  `companyId`, re-verified on disk at call time, with cross-company overlap
  and sharing already excluded at parse time.
- No agent-writable data path (project row, issue body, request payload) can
  change which directory this returns.
- Any path opened through `assertPathWithinArchifyTrustedRoot` is guaranteed,
  at the moment of the check, to canonicalize inside the trusted root.

Not guaranteed (out of scope for this mechanism):
- That `companyId` itself was sourced correctly. **Callers must pass the
  `companyId` from the authenticated/server-bound execution context (the
  issue's own `companyId`, not a client-supplied value)** — this module does
  not perform authorization, only root resolution for the id it is given.
- Write access: this module never returns anything other than a path; opening
  it read-only, and keeping it read-only, is the caller's responsibility.
- Protection against a TOCTOU window between this check and the caller's own
  `fs.open`/`fs.read` call — callers reading many files should re-validate
  symlink-heavy paths or open with `O_NOFOLLOW` where the runtime supports it.
- Any content-level trust judgment about what is inside the root (that is
  Takumi's snapshot/qualification responsibility, per MON-1419 and MON-1485's
  scope note: "Takumi conserve snapshot et intégration").

## Verification

`server/src/services/archify-trusted-root.test.ts` exercises two isolated
company fixtures in a temp directory (no real repository is touched):
cross-company isolation, an unregistered/foreign company id, a deleted root,
a file in place of a directory, a symlink escaping the allowed base dir, a
concurrent symlink substitution after load, nested/overlapping roots between
two companies, two companies sharing one physical directory, a safe nested
path, and a symlink planted inside a root to escape it.

Run: `pnpm exec vitest run server/src/services/archify-trusted-root.test.ts`.

## Not covered by this change

No production environment variable is set and no deployment configuration is
changed by this PR — `PAPERCLIP_ARCHIFY_TRUSTED_ROOTS` is unset by default, so
`resolveArchifyTrustedRoot` refuses every company until an operator
configures it. Wiring Archify's plugin (MON-1419) to call this module, and
setting the real per-company mapping for a deployment, are separate,
explicitly out-of-scope follow-ups gated by their own review.
