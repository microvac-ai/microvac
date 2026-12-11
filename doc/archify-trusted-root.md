# Archify trusted repository root (MON-1485, hardened in MON-1487, MON-1492)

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

## MON-1497: 0700 does not separate same-UID processes

Every mechanism below (pinned fd, identity re-check, fd-relative opens)
operates at the *path* level: it defends against a wrong, swapped, or
symlinked *path* being trusted. None of it is a process-isolation boundary.

A 0700 directory only restricts *other UIDs* from opening it by path. It says
nothing about a process that shares this server's UID and reaches the
*already-open* directory handle this module pins (see "Parse-time pinning"
below) through `/proc/<server-pid>/fd/<rootFd>/<name>` — that access goes
through the kernel's file-descriptor table, not through filename resolution,
so the directory's own mode bits never come into play. A synthetic fixture
(`server/src/services/archify-trusted-root.test.ts`, "demonstrates the threat
model") confirms this concretely: a plain child process of the same UID reads
a file inside a 0700 directory through its parent's open fd, exit 0, content
read back verbatim. Whether a *specific* deployment's actual process topology
(does the server ever run company-adversarial code under the same UID as
itself, as a child or otherwise?) permits this is a deployment fact this
module cannot observe or control from inside one Node process — do not treat
the fixture as proof either way about any particular deployment.

This module cannot manufacture real process isolation (distinct UIDs,
containers, VMs) itself. Mirroring the mechanism/policy split above, it
instead fails closed: it refuses to pin or resolve *any* company's root until
the deployment explicitly attests, via
`PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY`, that a real boundary exists.

- `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY`: required, checked before
  anything else in this module runs. Must be exactly one of
  `dedicated_os_user_per_company`, `dedicated_container_per_company`, or
  `dedicated_vm_per_company`. Unset, empty, or any other value makes every
  call refuse with `process_isolation_not_attested` — no directory is ever
  opened or pinned in that state, so there is nothing for the procfs attack
  above to find.
- Setting this variable is **only safe if the stated boundary genuinely
  exists** for every process that could run company-adversarial code on this
  host (including Archify's own future callers per MON-1419, and anything
  else sharing this server's UID). This module has no way to verify the
  attestation is true; it only refuses the unattested default. Declaring a
  boundary that isn't actually enforced is equivalent to disabling this
  protection while believing it is still active — worse than leaving the
  variable unset.
- Checked on every (re)parse alongside the other two env vars (cache
  invalidation triggers on any of the three changing); see
  `getArchifyProcessIsolationBoundary()` for callers (e.g. Takumi's
  snapshot/Archify integration) that want to check this ahead of a whole
  batch of calls rather than on each one.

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

### Parse-time pinning: a held directory handle, not just a recorded path

**MON-1487 fixed a gap in this mechanism.** The original call-time check
compared `realpath(configuredPath)` as a *string* against the canonical path
recorded at load time. That catches a swapped symlink, but not the actual
reported attack: rename the trusted directory away (so it no longer exists
under that name), then move a different, attacker-controlled directory to the
exact same configured path. No symlink is involved, so the path string is
unchanged and `realpath` returns the identical string even though the
directory behind it is now someone else's — the old string comparison
accepted this.

The fix: as soon as an entry is judged trustworthy (at config parse time, not
lazily on first use — so a substitution attempted *before* any caller ever
resolves this company's root is caught too), the module opens it with
`O_DIRECTORY` and keeps that file descriptor open for the process's
lifetime. A kernel-held fd keeps its original inode alive and un-reusable for
as long as it stays open, even past unlink/rename of every path that used to
name it. That is the actual safety property — not the (dev, ino) *numbers* by
themselves, which the kernel could in principle reissue to a new allocation
once the original inode is freed. Pinning the fd is what prevents that
freeing from ever happening while the process runs.

### Call-time (every resolution) re-verification

`resolveArchifyTrustedRoot(companyId)` never trusts the canonical path it
computed when the config was parsed. On every call it:
1. Re-resolves the configured path's `realpath` right now.
2. Confirms it still exists and is still a directory.
3. Compares the freshly resolved path's (dev, ino), from a fresh `stat`,
   against an `fstat` of the **pinned, still-open handle** from load time —
   not merely the canonical path string. If a symlink was swapped (the
   original TOCTOU case) or a different directory was moved to the exact same
   path (the MON-1487 case — same string, different inode), this identity
   check fails and the call is refused with `root_substituted` instead of
   silently opening whatever now sits there.

`assertPathWithinArchifyTrustedRoot(companyId, candidatePath)` additionally
resolves `candidatePath` with `realpath`, checks it is the root itself or a
descendant of it, and checks it sits on the same filesystem device as the
pinned root, so a symlink planted *inside* an otherwise-trusted root, or a
foreign mount nested at a path that would otherwise parse as "within", cannot
be used to read a file outside that root.

### Non-blocking open: refusing special files without ever blocking on them

**MON-1492 fixed a second gap.** `openArchifyTrustedRootPath`'s fstat-based
type check (`target_not_regular_file` below) only runs *after* the file is
opened. The original `fs.openSync` call used plain `O_RDONLY`, and POSIX
`open(2)` of a FIFO with no current writer blocks the calling process until
some other process opens that same path for writing — indefinitely, if
nothing ever does. A FIFO (or similarly blocking special file) placed inside
an otherwise-trusted root, or swapped in concurrently in place of a regular
file, could therefore hang the whole process before the type check ever had
a chance to reject it. Reproduced with a synthetic `mkfifo` fixture and no
writer, under a 3s test timeout, with no real repository root touched.

The fix: the open call also sets `O_NONBLOCK`. An `O_RDONLY | O_NONBLOCK`
open of a FIFO returns immediately regardless of whether a writer exists, so
control reaches the existing fstat check, which rejects it with
`target_not_regular_file` before a single byte of its content is ever read.
`O_NONBLOCK` has no effect on a regular file's open or read semantics per
POSIX, so legitimate reads of ordinary files are unaffected. This closes the
gap for every special-file type reachable through this path, not only FIFOs:
the type check downstream already rejects anything that isn't a file (or a
directory when `allowDirectory` is set), it just could not be reached safely
before this fix.

### Closing the acknowledged open-time TOCTOU window

This document used to note, as an accepted limitation, that a window remained
between `assertPathWithinArchifyTrustedRoot`'s check and a caller's own later
`fs.open` of that same path string — two separate syscalls, so the
filesystem could change in between. `assertPathWithinArchifyTrustedRoot`
still has that property if a caller keeps re-opening by path string.

For callers that can switch to root-relative paths, `openArchifyTrustedRootPath(companyId, relativePath)` and `readArchifyTrustedRootFile(companyId, relativePath)` close
this window: they open `/proc/self/fd/<pinned-root-fd>/<relativePath>`, which
starts kernel path resolution from the already-open, kernel-pinned directory
rather than from a path string that could have been re-pointed. The final
path component is refused if it is a symlink (`O_NOFOLLOW`), and the
resolved target is independently re-verified — via the *opened fd's own*
`/proc/self/fd` entry, not a second path-based stat — to still canonicalize
inside the root and sit on the same filesystem device, before the handle is
returned to the caller.

This mechanism:
- Only resolves on Linux (it requires `/proc`). On another platform it fails
  closed with `platform_unsupported` rather than silently falling back to an
  unguarded path-based open.
- Rejects any `relativePath` that is absolute or contains a `..` segment
  before doing anything else (`invalid_relative_path`), because `..` inside
  the fd-relative path would otherwise still ascend past the intended root in
  the kernel's normal path resolution — the fd only pins the *starting
  point*, not a chroot-style boundary.
- Does not protect against an intermediate symlink planted *inside* the root
  by a malicious or compromised writer, pointing back outside, created
  between provisioning and this call; the final-component `O_NOFOLLOW` plus
  the post-open re-verification catch that for the common case, but a
  mid-path symlink escape followed immediately by the kernel's own resolution
  is a provisioning-trust problem this module does not fully eliminate.
- Leaves the returned file descriptor owned by the caller, who must close it
  (`readArchifyTrustedRootFile` does this for you).

### Provisioning contract: no world-writable path to the root

A world-writable directory without the sticky bit (the convention `/tmp`
uses: mode `1777`) lets *any* other local user unlink or rename entries they
do not own — exactly the capability the MON-1487 attack needs to retarget a
trusted root's name. Parse-time validation now also rejects a configured root
when either the root directory itself, or its immediate parent, is
world-writable without a sticky bit. Provision the root under an
owner-restricted directory, or — if it must live under a shared, widely
writable parent — ensure that parent carries the sticky bit, exactly like
`/tmp`.

### Considered and deliberately out of scope

- **UID**: the pinned handle's ownership is not itself compared across calls
  (a legitimate `chown` on an otherwise-untouched, correctly-pinned directory
  is not an attack); instead, the parse-time world-writable-without-sticky-bit
  check above targets the actual capability (who can rename the path) rather
  than guessing at ownership drift.
- **Mounts**: a bind-remount of a different filesystem at the same path still
  presents as a different inode to a fresh `stat`, so the pinned-fd identity
  check still catches it; `assertPathWithinArchifyTrustedRoot` additionally
  checks the candidate's device id against the root's for defense in depth.
- **Hardlinks**: a hardlink inside the root to a file that also has a name
  outside it is not an escape — reading it returns exactly the root-resident
  name's content, which is identical either way. Creating such a link already
  requires write access to the root before it is ever trusted, which is a
  provisioning-time concern this module does not (and cannot, after the
  fact) second-guess.

## Contract for callers (Takumi / Archify integration)

```ts
import {
  resolveArchifyTrustedRoot,
  assertPathWithinArchifyTrustedRoot,
  openArchifyTrustedRootPath,
  readArchifyTrustedRootFile,
} from "../services/archify-trusted-root.js";

const result = resolveArchifyTrustedRoot(companyId);
if (!result.ok) {
  // result.reason: "no_trusted_root_configured" | "root_missing"
  //              | "root_not_directory" | "root_substituted"
  //              | "process_isolation_not_attested"
  // Refuse the request; do not fall back to projectWorkspaces.cwd.
}
// result.root is the canonical, read-only-safe directory for `companyId`.

// Preferred for reading files: root-relative path, opened through the
// pinned handle, TOCTOU-safe end to end (Linux only; see above).
const read = readArchifyTrustedRootFile(companyId, "src/index.ts");
if (!read.ok) {
  // read.reason adds "invalid_relative_path" | "platform_unsupported"
  //             | "target_missing" | "target_not_regular_file"
  //             to the resolveArchifyTrustedRoot reasons above.
}
// read.data is the file's bytes.

// Only if you must work with an already-resolved absolute path (legacy
// callers, or paths that did not originate as root-relative):
const file = assertPathWithinArchifyTrustedRoot(companyId, candidateFilePath);
if (!file.ok) {
  // reason "path_escapes_root" also covers the two reasons above.
}
// file.path is safe to open read-only, but re-validate or use
// `openArchifyTrustedRootPath` if there is any delay before the actual open.
```

Guarantees:
- No company's root is ever pinned or resolved unless the deployment has
  attested, via `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY`, a real
  inter-process boundary (MON-1497) — closing the specific gap that path-level
  protections cannot: a same-UID process reading an already-open directory
  handle through `/proc/<server-pid>/fd/<fd>`.
- The resolved root is the one configured by the deployment for exactly that
  `companyId`, re-verified on disk at call time via an identity check against
  a directory handle pinned (and held open) since parse time — not merely a
  path string comparison — with cross-company overlap and sharing already
  excluded at parse time.
- No agent-writable data path (project row, issue body, request payload) can
  change which directory this returns.
- Any path opened through `assertPathWithinArchifyTrustedRoot` is guaranteed,
  at the moment of the check, to canonicalize inside the trusted root and sit
  on the same filesystem device as it.
- Any path opened through `openArchifyTrustedRootPath` /
  `readArchifyTrustedRootFile` is guaranteed, for the fd actually returned (not
  a separate check before a later open), to canonicalize inside the trusted
  root — closing the TOCTOU window the two functions above cannot.

Not guaranteed (out of scope for this mechanism):
- That the attested `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY` value is
  *true*. This module checks that something was declared, not that the
  declared boundary is actually enforced on this host — see MON-1497 above.
- That `companyId` itself was sourced correctly. **Callers must pass the
  `companyId` from the authenticated/server-bound execution context (the
  issue's own `companyId`, not a client-supplied value)** — this module does
  not perform authorization, only root resolution for the id it is given.
- Write access: this module never returns anything other than a path or an
  O_RDONLY-opened fd; keeping access read-only beyond that is the caller's
  responsibility.
- A TOCTOU window between `assertPathWithinArchifyTrustedRoot`'s check and a
  caller's own later `fs.open`/`fs.read` of that same path string — use
  `openArchifyTrustedRootPath`/`readArchifyTrustedRootFile` with a
  root-relative path instead when the caller can.
- An intermediate symlink planted *inside* an already-trusted root by a
  malicious or compromised writer, discovered between provisioning and a
  given call — see "Considered and deliberately out of scope" above.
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
path, a symlink planted inside a root to escape it, a different directory
moved to the exact same configured path with no symlink involved (the
MON-1487 reproduction), the same swap interleaved across two companies' resolutions, a root
provisioned under a world-writable parent with and without the sticky bit, a
FIFO with no writer refused instead of blocking the process (MON-1492,
covering both `openArchifyTrustedRootPath` and `readArchifyTrustedRootFile`),
and the `openArchifyTrustedRootPath` /
`readArchifyTrustedRootFile` mechanism (valid read, absolute/traversal
rejection, a symlink as the final path component, a missing target, the
same-path swap, and a hardlink from outside the root).

Run: `pnpm exec vitest run server/src/services/archify-trusted-root.test.ts`.

MON-1497 adds its own describe block: the same-UID child-via-procfs fixture
(documents the threat model premise), fail-closed with no attestation set,
fail-closed on an unrecognized attestation value, normal resolution once a
recognized boundary is attested, live re-parsing when only the attestation
variable changes (on then off then on again), and two-company isolation
still holding once attested.

## Not covered by this change

No production environment variable is set and no deployment configuration is
changed by this PR — `PAPERCLIP_ARCHIFY_TRUSTED_ROOTS` and
`PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY` are both unset by default, so
`resolveArchifyTrustedRoot` refuses every company (now with
`process_isolation_not_attested` taking priority) until an operator
configures both. Wiring Archify's plugin (MON-1419) to call this module,
actually provisioning a real per-company process boundary, and setting the
real per-company root mapping for a deployment are separate, explicitly
out-of-scope follow-ups gated by their own review.
