# Archify trusted repository root (MON-1485, hardened in MON-1487, MON-1492, MON-1500)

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
  `dedicated_os_user_per_company`, `dedicated_container_per_company`,
  `dedicated_vm_per_company`, or `single_operator_trusted_companies`. Unset,
  empty, or any other value makes every
  call refuse with `process_isolation_not_attested` — no directory is ever
  opened or pinned in that state, so there is nothing for the procfs attack
  above to find.
- `single_operator_trusted_companies` attests that no inter-company boundary
  exists and that none is needed: one operator owns every company on the
  instance and trusts them equally. It is true for a personal instance where
  every company's agents already run under the server's UID. It is false on
  any instance that serves tenants who must not read each other's
  repositories. With this value, a company can read any other company's
  configured trusted root through the procfs path above. Path-level
  protections, the fd walk, and the per-analysis sandbox still apply. Each
  parse logs a warning that companies are not isolated, also returned by
  `getArchifyTrustedRootConfigWarnings()`.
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

### Descriptor-relative traversal (MON-1500)

Module: `server/src/services/archify-fd-walk.ts`, used by
`openArchifyTrustedRootPath`, `readArchifyTrustedRootFile` and
`walkArchifyTrustedRoot`.

A path is never handed to the kernel as a whole. Each component is opened
one name at a time, relative to its already-open parent descriptor (starting
from a walk-local handle re-opened from the pinned root), with
`O_PATH | O_NOFOLLOW`. On that `O_PATH` descriptor, before anything is opened
for reading:

1. `/proc/self/fdinfo/<fd>` must show the `O_PATH` flag (proof the kernel
   applied it) and a `mnt_id`.
2. `fstat` gives the inode type. A symlink is refused at any depth (`symlink`)
   and never followed. Anything other than a directory or a regular file
   (FIFO, socket, character or block device) is refused (`special_file`). An
   `O_PATH` open runs no driver `open` handler and never blocks, so a device's
   open-time side effects and a FIFO without a writer are both impossible,
   not merely caught afterwards.
3. The `mnt_id` and `st_dev` must equal the root's. A different `mnt_id`
   refuses every mount crossing (`mount_crossing`), including a same-device
   bind mount, which `st_dev` alone cannot see.
4. The kernel's path for the descriptor (`readlink /proc/self/fd/<fd>`) must
   equal the root's canonical path joined with the relative path. An entry
   whose ancestor was renamed or moved out of the root since it was listed,
   or that was deleted, is refused (`path_changed_during_walk`).

Only then is a regular file re-opened `O_RDONLY | O_NONBLOCK | O_NOCTTY`
through its own descriptor's `/proc/self/fd` magic link, which designates
that exact inode (its type cannot change), and its `(dev, ino)` re-checked.
Directories are listed by re-opening them the same way.

Required primitives: Linux, an architecture where `O_PATH` is `0o10000000`
(x64, ia32, arm64, arm, ppc64, s390x, riscv64, loong64), `/proc/self/fd` and
`/proc/self/fdinfo` with `mnt_id` (Linux 3.15+). Anything missing is refused
with `platform_unsupported`; there is no path-based fallback.

`relativePath` arguments are still rejected up front when absolute or
containing an empty, `.` or `..` segment (`invalid_relative_path`).

### Walking a root for the snapshot

`walkArchifyTrustedRoot(companyId, visit, options)` walks the root depth
first, in byte-sorted order, and calls `visit` once per entry:

- `{ kind: "directory", relativePath, mode }`: return `"skip"` to not
  descend into it.
- `{ kind: "file", relativePath, size, mode, nlink, read() }`: `read()`
  returns the bytes, at most `maxFileBytes`. It is valid only during the
  visit; afterwards it returns `entry_closed`. Files the visitor does not
  read are never opened for reading.
- `{ kind: "rejected", relativePath, reason, detail }`, with `reason` one of
  `symlink`, `special_file`, `mount_crossing`, `hardlinked_file`,
  `file_too_large`, `path_changed_during_walk`, `invalid_name` (not valid
  UTF-8) or `entry_vanished`. Rejected entries are never followed, read or
  descended into.

Limits (`ARCHIFY_WALK_DEFAULT_LIMITS`): `maxDepth` 64 (a direct child of the
root has depth 1), `maxEntries` 100 000 (rejected entries count),
`maxFileBytes` 8 MiB. Exceeding `maxDepth` or `maxEntries` fails the whole
walk with `limit_exceeded`; it is never truncated silently.

Hardlinks: a regular file with more than one link is rejected
(`hardlinked_file`) unless `allowHardlinks: true`. The walk cannot tell where
the other names live, and a snapshot exports content in bulk, so it fails
closed; `fs.protected_hardlinks` is a host setting this module does not
verify. `readArchifyTrustedRootFile` keeps reading hardlinked files (see
"Considered and deliberately out of scope").

Root stability: the walk runs entirely on the pinned inode. At the end the
configured path is re-verified against it; a root renamed or replaced during
the walk makes the result `root_substituted`, and the caller must discard
everything it collected.

Cleanup: at most one `O_PATH` descriptor per depth level plus one read
descriptor are open at a time, and every one of them is closed before the
walk returns or throws, including when `visit` throws (the exception
propagates). The walk is synchronous; run it in a worker thread for a large
root.

A walk returns `ok: false` and no partial result when: the root cannot be
trusted at the start (every `resolveArchifyTrustedRoot` reason), a required
primitive is missing (`platform_unsupported`), a limit is exceeded
(`limit_exceeded`), a directory cannot be listed (`directory_unreadable`),
or the root changed during the walk (`root_substituted`).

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
- **Mounts**: a root replaced by a mount at its configured path presents a
  different inode, so the pinned-fd identity check catches it. A mount
  anywhere *inside* the root is refused by `mount_crossing` (see
  "Descriptor-relative traversal").
- **Hardlinks in single-file reads**: `readArchifyTrustedRootFile` reads a
  hardlinked file: reading it returns exactly the root-resident name's
  content. Creating such a link needs write access inside the root, and with
  `fs.protected_hardlinks=1` the linker must own the target or be able to
  read and write it. The snapshot walk refuses them by default instead.

## Contract for callers (Takumi / Archify integration)

```ts
import {
  resolveArchifyTrustedRoot,
  walkArchifyTrustedRoot,
  readArchifyTrustedRootFile,
  openArchifyTrustedRootPath,
  assertPathWithinArchifyTrustedRoot,
} from "../services/archify-trusted-root.js";

// Snapshot (MON-1482): walk, filter, read.
const files: { path: string; data: Buffer }[] = [];
const walk = walkArchifyTrustedRoot(companyId, (entry) => {
  if (entry.kind === "directory") return entry.relativePath === ".git" ? "skip" : undefined;
  if (entry.kind === "rejected") return; // record entry.reason if the snapshot reports it
  const read = entry.read();
  if (read.ok) files.push({ path: entry.relativePath, data: read.data });
}, { maxFileBytes: 1024 * 1024 });
if (!walk.ok) {
  // walk.reason: any resolveArchifyTrustedRoot reason, "platform_unsupported",
  // "limit_exceeded", "directory_unreadable". Discard `files`.
}

// One file by root-relative path.
const read = readArchifyTrustedRootFile(companyId, "src/index.ts");
if (!read.ok) {
  // read.reason adds "invalid_relative_path" | "platform_unsupported"
  //   | "target_missing" | "target_not_regular_file" | "path_escapes_root"
  //   | "mount_crossing" to the resolveArchifyTrustedRoot reasons.
}

// resolveArchifyTrustedRoot(companyId): the root itself; reasons
// "no_trusted_root_configured" | "root_missing" | "root_not_directory"
// | "root_substituted" | "process_isolation_not_attested". Never fall back
// to projectWorkspaces.cwd.
// assertPathWithinArchifyTrustedRoot: legacy absolute paths only; it checks a
// path string, so prefer the two descriptor-based APIs above.
```

Guarantees:
- No company's root is ever pinned or resolved unless the deployment has
  attested, via `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY`, a real
  inter-process boundary (MON-1497) or, explicitly, that it needs none
  (`single_operator_trusted_companies`).
- The resolved root is the one configured by the deployment for exactly that
  `companyId`, re-verified on disk at call time against a directory handle
  pinned since parse time, with cross-company overlap and sharing excluded at
  parse time. No agent-writable data path can change it.
- `walkArchifyTrustedRoot`, `openArchifyTrustedRootPath` and
  `readArchifyTrustedRootFile` only ever return content of a directory or
  regular file that, when its descriptor was checked, sat at exactly
  root + relative path on the root's own mount, reached without following
  any symlink, and identified by the descriptor actually read. No special
  file is ever opened for reading, and none of them can block on one.
- A walk is complete or refused: never truncated, and refused if the root
  changed while it ran.

Not guaranteed (out of scope for this mechanism):
- That the attested `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY` value is
  *true* (see MON-1497 above).
- That `companyId` itself was sourced correctly. **Callers must pass the
  `companyId` from the authenticated/server-bound execution context (the
  issue's own `companyId`, not a client-supplied value)**; this module does
  not perform authorization.
- Write access: these functions only return paths and `O_RDONLY`
  descriptors.
- A consistent point-in-time copy: files modified while the walk runs are
  read as they are at read time. Each file is still the checked inode, and
  bounded by `maxFileBytes`.
- A TOCTOU window between `assertPathWithinArchifyTrustedRoot`'s check and a
  caller's own later open of that path string.
- Content-level judgments (secret filtering, quotas, what goes into the
  snapshot): MON-1482.

## Snapshot helper

`server/src/services/archify-snapshot.ts` supplies a temporary copy to a
server-side callback. The caller must take the company ID from an authenticated
server-bound context, not from client input. The helper is not an authorization
API and has no route or plugin caller. It uses the isolation attestation above;
operators must also keep the temporary filesystem inside that boundary.

The helper selects `.ts` and `.tsx` files, excludes hidden paths, node_modules
and paths containing sensitive name fragments, and rejects PEM private key
markers. Name and marker filtering cannot guarantee that source code contains
no secrets: a token with an ordinary name or an unrecognized format may pass.
Do not export a snapshot to an external service on this basis. A separate
content-handling policy is required before such use (MON-1506 does not change
this; see "Not covered by this change").

The copy has 10,000 files, 64 MiB total and 1 MiB per file as hard limits.
Symlinks, special files and hardlinks are omitted; other walker rejections
abort the operation. This copy is not a point-in-time snapshot: a file
modified mid-walk is read as it is at read time.

### Lifecycle and quotas (MON-1506, fixes F2/F3/F6 of MON-1504)

Module: `server/src/services/archify-snapshot-store.ts` (lifecycle, quotas),
`server/src/services/archify-snapshot-worker.ts` (the walk, moved off the
event loop).

- **F2 — crash/shutdown cleanup.** The copy is created under
  `PAPERCLIP_ARCHIFY_SNAPSHOT_BASE_DIR` (optional; defaults to a dedicated,
  owner-restricted (0700) `archify-snapshots` subdirectory of `os.tmpdir()`
  created on first use, falling back to the raw `os.tmpdir()` only if that
  subdirectory cannot be created or verified safe; an operator override must
  be absolute, resolve to a directory, and pass the same
  world-writable-without-sticky-bit check as the trusted root itself, or the
  default is used). Three independent mechanisms bound how long a copy can
  survive:
  1. A `process.on("exit")` hook force-removes every snapshot directory still
     tracked as in-flight. `process.exit()` only runs *synchronous* "exit"
     listeners before the process actually terminates — `fs.rmSync` is
     synchronous, so this also covers an abrupt `process.exit()` call made
     while a snapshot's own consumer is still running, not only an orderly
     shutdown.
  2. `purgeOrphanArchifySnapshotsAtStartup()` runs once, early in server
     startup (`server/src/index.ts`, before anything else touches the
     filesystem on this path). It never trusts the `archify-snapshot-*` name
     prefix alone (MON-1507): the base directory is shared disk space, and
     that prefix is public, guessable shape that anything else — another
     tool, an operator's own scratch directory, a future bug — could use.
     The marker file's exact JSON shape is equally public (it is this
     module's own source): MON-1509 found that a same-uid writer could copy
     that shape verbatim onto a directory it does not own and have the
     original design purge treat it as proof of origin. `createArchifySnapshotDirectory`
     now also records, alongside the marker (`.archify-snapshot-origin.json`,
     magic value, creating pid, creation time, and a random per-directory
     token), a matching entry in a private ledger file
     (`.archify-snapshot-ledger.json`) next to the base directory, written
     only by this module. Before removing a same-prefixed directory the
     purge requires, in order: the directory is owned by this process's own
     user; it carries a marker that parses in this module's exact shape
     (including the token); the base directory's ledger has an entry for
     that exact directory name whose token and pid agree with the marker's
     own; and the marker's pid no longer names a live process
     (`process.kill(pid, 0)` returning `ESRCH`) — protection des processus
     actifs, so a directory whose creating process is still running
     elsewhere on the host is left alone even though it matches every other
     check. Any directory that fails one of these is left in place and
     logged, never force-removed on a guess. The permission-restoring retry
     inside `cleanupArchifySnapshotDirectory` (see F6 below) never follows a
     symlink either: a symlink entry inside the snapshot is skipped outright
     (not chmod'd, not descended into), so a consumer- or attacker-planted
     symlink pointing outside the snapshot cannot have its target's
     permissions widened or, since `fs.rmSync` never follows a symlink when
     removing, deleted.
  3. Normal `finally`-driven cleanup after each use, unchanged in spirit from
     before MON-1506, now resilient (see F6).
  - **MON-1521 — same-uid forgery of both the marker and the ledger.** The
    MON-1509 ledger still rests on filesystem state (the marker inside the
    candidate directory, the ledger entry beside the base directory) that a
    process sharing this module's own uid can write just as freely as this
    module itself can. A synthetic fixture confirmed a same-uid attacker that
    forges *both* files together — not just the marker — defeated the
    MON-1509 ledger check and had the purge remove foreign data
    (`server/src/services/archify-snapshot-lifecycle.test.ts`, "purges
    unrelated same-uid data when both marker and private ledger are
    forged"). No scheme built only from files this process can read and
    write can prove anything about who else can also read and write them.
    Both snapshot creation (`acquireArchifySnapshotSlot`) and the startup
    purge (`purgeOrphanArchifySnapshotsAtStartup`) now fail closed on this:
    neither runs at all — nothing is ever created, nothing already on disk
    is ever scanned or removed — unless the deployment explicitly attests a
    real inter-process isolation boundary via
    `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY` (the same env var and
    values `archify-trusted-root.ts` already requires for MON-1497, read
    through `getArchifyProcessIsolationBoundary()`). Unset (the default):
    every snapshot request throws `ArchifySnapshotProcessIsolationError`
    ("archify_snapshot_process_isolation_not_attested") before any
    directory, marker or ledger entry is written, and the startup purge logs
    its refusal and scans nothing. Attested: the same-uid adversary this
    module cannot otherwise rule out is assumed not to exist by the
    deployment's own declaration — the same assumption the trusted-root
    module already makes for company-root pinning — and the MON-1507/1509
    marker-plus-ledger checks above remain in force as defense in depth.
  - Residual, still not covered once a boundary is genuinely attested (so a
    same-uid attacker is assumed absent by definition): two server processes
    sharing one base directory concurrently (the operator must give each
    process, or each host, its own base directory, the same assumption the
    trusted-root module makes about its own isolation attestation; a
    concurrent ledger write from a second process can also lose the first
    process's entry, which only makes a future purge more conservative, not
    less); a `SIGKILL` delivered to the process (no user code, including
    "exit" listeners, runs at all — only the next process's startup purge
    recovers that directory); a pid reused by an unrelated process between
    this process's crash and the next startup purge — the purge then reads
    that unrelated process as "still alive" and leaves the orphan in place
    (fails safe, at the cost of a slower reclaim) rather than removing it;
    the ownership check is skipped entirely on platforms with no uid concept
    (`process.getuid` undefined, e.g. Windows), where the marker, ledger and
    liveness checks are the only guards left.
- **F3 — bounded concurrency, and work off the event loop.** The walk and
  copy (previously synchronous, inline, unbounded) now run inside a
  `worker_thread` (`archify-snapshot-worker.ts`), so a large tree's walk no
  longer blocks this process's event loop or any other request it is
  serving; a 30s default timeout (`PAPERCLIP_ARCHIFY_SNAPSHOT_WALK_TIMEOUT_MS`)
  terminates a hung or runaway worker. Before any directory is created,
  `acquireArchifySnapshotSlot(companyId)` reserves one global slot
  (`PAPERCLIP_ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL`, default 4) and one
  per-company slot (`PAPERCLIP_ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY`,
  default 2); a caller over either limit is refused synchronously
  (`ArchifySnapshotConcurrencyLimitError`), never queued. The consumer
  callback itself is bounded by a separate timeout
  (`PAPERCLIP_ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS`, default 2 minutes): on
  expiry the helper rejects immediately, but the copy and its concurrency slot
  remain held until the callback settles. An indefinitely running callback can
  therefore retain both indefinitely; the timeout does not cancel it.
- **F6 — cleanup must never mask the real result.** Removal
  (`cleanupArchifySnapshotDirectory`) retries via `fs.rmSync`'s own backoff,
  then restores permissions (a consumer may have narrowed them on part of the
  copy) and retries once more. It never throws: a failure after both attempts
  is logged and otherwise swallowed, so it can never replace the result or
  error the caller is already returning, and the startup purge above is the
  backstop for anything still left on disk.

Each of these is proven red-green in
`server/src/services/archify-snapshot-lifecycle.test.ts`: an orphan purged at
startup via its origin marker and matching ledger entry; a same-prefixed
directory with no marker, a marker missing the ledger's matching token
(including a forged marker that also carries a plausible-looking `token`
field), a ledger entry whose token disagrees with the directory's own
marker, or whose marker's owning process is still alive, all left untouched
(MON-1507, MON-1509); a tracked directory force-removed when the `exit`
event fires, including from inside a running callback simulating
`process.exit()`; a consumer's own thrown error still surfacing over a
simulated permission-based cleanup failure; a symlink inside the snapshot
never chmod'd or followed during that same permission-restoring retry, so
the foreign file or directory it points at is neither modified nor removed
(MON-1509); event-loop timers still ticking during a 2,500-file walk; global
and per-company concurrency refusals, independent of each other; and a
timed-out callback's rejection arriving well before its own lingering sleep
finishes, with no `unhandledRejection` from the lingering call once it
finally touches the already-removed directory.

The traversal was synchronous and unsuitable for the server event loop before
this change; it no longer is (see F3 above).

## Verification

Run: `pnpm exec vitest run server/src/services/archify-trusted-root.test.ts server/src/services/archify-trusted-walk.test.ts server/src/services/archify-snapshot.test.ts server/src/services/archify-snapshot-lifecycle.test.ts`.

Every fixture lives in a fresh temp directory; no real repository is read.

`archify-trusted-root.test.ts` covers root resolution: cross-company
isolation, an unregistered company, a deleted root, a file in place of a
directory, a symlink escaping the base dir, symlink and same-path (MON-1487)
substitutions, overlapping and shared roots, world-writable parents, FIFOs
without a writer, single-file reads, and the MON-1497 attestation gate with
its same-UID procfs threat-model fixture.

`archify-trusted-walk.test.ts` covers MON-1500: sorted walk and `skip`,
symlinks to files and directories, an intermediate symlink in a single-file
read, a FIFO without a writer, a unix socket classified without the
`open(2)` that would fail with `ENXIO`, hardlinks (rejected by default,
reported on opt-in), `maxFileBytes`, a directory swapped for a symlink to
another company after listing, a directory moved out of the root mid-walk,
the root replaced mid-walk, a live attacker process flipping a directory and
a symlink to another company while walks and reads run, `maxEntries` and
`maxDepth`, descriptor cleanup after success, visitor error and limit, the
attestation gate, a non-Linux platform, and a same-device bind mount of
another company's directory inside the root.

The bind-mount case needs a mount namespace: it uses `bwrap` when the host
allows it, else passwordless `sudo` with `unshare -m` (GitHub-hosted
runners), and is reported as skipped, never passed, when neither exists.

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

MON-1506 (lifecycle and quotas for the snapshot helper, F2/F3/F6 above) is
scoped the same way: infrastructure only. It does not touch content-level
judgments (what the snapshot includes, secret filtering, export policy —
MON-1482's own scope) or the still-open F1/F4/F5/F7 findings from MON-1504,
which remain for Takumi's integration pass and its own independent
re-review.
