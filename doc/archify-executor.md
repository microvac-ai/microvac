# Archify isolated executor (MON-1538)

## What this is

`server/src/services/archify-executor.ts` is the mechanism MON-1483 asked
for: run one untrusted process under the ordinary Microvac image profile,
with no network and no forwarded secrets, under aggregate CPU/memory/duration
limits, and with every descendant confirmed stopped before the caller's
promise resolves — so a caller that deletes workspace data right after
`await runArchifyIsolatedExecutor(...)` never races a child that is still
alive (the fact behind `archify-snapshot-store.ts:477`'s `process.on("exit")`
purge running while a child can still be active).

That exit-hook race is now also closed for an *orderly* shutdown, where an
async wait is actually available (MON-1560): `archify-snapshot-store.ts`'s
`drainArchifySnapshotsGracefully()` calls this module's
`drainActiveArchifyExecutorRuns()` to wait for every in-flight run's cgroup
to confirm empty before purging any tracked snapshot directory. The
integration (MON-1419/MON-1483) must call `drainArchifySnapshotsGracefully`
early in the server's ordered shutdown sequence, before the process ever
reaches `"exit"` — the bare `process.on("exit")` hook stays as the
crash-only last resort it always was, since it can only run strictly
synchronous code and can never confirm a cgroup itself.

Core (this module) provides the mechanism. Takumi's Archify integration
(MON-1419, continuing MON-1483) is the caller: it wires this to `archify
prepare`, chooses `command`/`args`/`workspaceDir`/limits for the real
use case, and owns the product behavior. This module does not know what
Archify is preparing; it only knows how to run one process safely.

## Fail-closed, mirroring `archify-trusted-root.ts`

`checkArchifyExecutorAvailability()` returns `{ ok: true }` only if every
guarantee below can actually be set up on the current host. Otherwise it
returns `{ ok: false, reason, detail }` and `runArchifyIsolatedExecutor`
refuses to spawn anything — it never runs a process unconfined because one
claimed guarantee could not be set up. Refusal reasons:

| reason | meaning |
| --- | --- |
| `platform_unsupported` | Not Linux (bubblewrap + cgroup v2 are Linux-only). |
| `process_isolation_not_attested` | `PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY` is unset/invalid — the same gate `archify-trusted-root.ts` uses (MON-1497). |
| `bwrap_unavailable` | `bwrap` is not runnable. Resolved for the Microvac target image at MON-1591 by installing bubblewrap in the production Dockerfile stage (no setuid bit, no added capability) — see "Target-image prerequisites" below for what can still make this fire on a given deployment host. |
| `cgroup_v2_unavailable` | cgroup v2 is not mounted, or this process's own cgroup path could not be resolved (e.g. a hybrid v1+v2 host). |
| `cgroup_delegation_unavailable` | cgroup v2 is present but the `cpu`/`memory`/`pids` controllers are not delegated to this process's cgroup — see "Operator requirement" below. |
| `disk_write_bound_unavailable` | Bounding bytes written under `workspaceDir` (MON-1640) could not be set up: either the `io` controller is not delegated (needed only when `workspaceDir` resolves to a real block device — see below), or `workspaceDir` could not be resolved to a backing device/filesystem at all (e.g. it does not exist yet, or sits on an anonymous-device filesystem such as overlayfs). Never raised when `workspaceDir` is on tmpfs/ramfs: there, `memoryBytes` already bounds it and no device bound is attempted. |
| `descendants_not_confirmed_stopped` | `cgroup.kill` did not leave the cgroup confirmed empty within the 5s confirmation window (MON-1540/MON-1546). A caller must treat this exactly like any other refusal: the run itself is reported failed, not succeeded with a flag to check. This is now also the refusal reported when the fallback `cgroup.procs` re-affirmation write fails and the resulting SIGKILL still cannot be confirmed to have emptied the cgroup — not the generic `cgroup_delegation_unavailable` an unconfirmed parent-only kill used to report (MON-1560). |

## Operator requirement: cgroup delegation

cgroup v2's "no internal process" rule refuses to enable
`cgroup.subtree_control` on a cgroup that directly holds any process. Most
deployments run the server as the sole process of its own systemd unit/scope
cgroup, which is exactly that case. This module works around it the way
systemd itself does for a unit's main PID: it moves itself into one
dedicated child cgroup (`archify-executor-self`) once per process, leaving
its own former cgroup free to delegate further children. This happens
automatically; no deployment action is required for the self-relocation
step itself.

What *is* required from the deployment: the server's own systemd unit (or
equivalent) must delegate the `cpu`, `memory`, and `pids` controllers to it
— e.g. a systemd unit with `Delegate=yes` (optionally `DelegateSubgroup=` to
control where runtime children land), or being the leaf of its own scope
with nothing else placed directly inside it. Without this, every run refuses
with `cgroup_delegation_unavailable`. `PAPERCLIP_ARCHIFY_EXECUTOR_CGROUP_BASE`
can override auto-detection (absolute path) for an environment where
`/proc/self/cgroup` auto-detection is not reliable.

Bounding disk writes (MON-1640) needs the `io` controller delegated in
addition to the three above, but **only** when `workspaceDir` resolves to a
real block device; a tmpfs/ramfs-backed workspace needs nothing extra (see
"What is and is not kernel-enforced" below). `Delegate=yes` alone does not
guarantee `io` is among the controllers actually delegated — that also
depends on what the parent slice/scope has enabled in its own
`cgroup.subtree_control`, which an operator placing `workspaceDir` on a real
block device should check (`cat /sys/fs/cgroup/<this process's
cgroup>/cgroup.controllers`) before relying on the bound.

**Explicit decision (MON-1640 security review, Miki):** a host that delegates
`cpu`/`memory`/`pids` but not `io`, with `workspaceDir` on a real block
device, now refuses every run (`disk_write_bound_unavailable`) instead of
running without a disk-write guarantee as it did before this ticket. This is
not a side effect to work around: it is the fail-closed behavior MON-1640's
own acceptance criteria required ("refuse avant exécution si cette garantie
manque"), and it follows the same policy this module already applies to
`cpu`/`memory`/`pids` delegation above — never trade a claimed guarantee for
availability. No production host runs this path today: the only caller
(MON-1419, Takumi's Archify integration) is blocked and not wired into any
deployment, so this does not change behavior on a live host as of this
writing. Whoever unblocks MON-1419 must confirm the target deployment host
delegates `io` (same check as above) before relying on
`runArchifyIsolatedExecutor` there; if it cannot, that is the same documented
operator decision as any other unmet guarantee in this module (see
"Target-image prerequisites" below) — not a change this module makes
silently.

## What the analysis sandbox sees of the Archify install (MON-1749)

The sandbox binds only `/usr`, `/bin`, `/lib` and `/lib64` read-only, plus
the workspace. `archify-analysis.ts` therefore does not launch the attested
`archify/bin/archify.mjs` through its `#!/usr/bin/env node` shebang. It runs
the server's own `node` (`realpath(process.execPath)`) by absolute path, with
the attested entry point as its first argument, and adds two read-only binds:
that interpreter binary and the attested package directory (the one holding
the `package.json` the reported version came from). Nothing else from the host
is exposed, and no `PATH` lookup happens inside the sandbox. A host install
outside `/usr`, such as a `systemd --user` service with Archify unpacked under
`$HOME`, works without root. Set `PAPERCLIP_ARCHIFY_ANALYSIS_COMMAND` to the
absolute path of `archify/bin/archify.mjs`.

On a host that delegates `cpu`/`memory`/`pids` but not `io`, put the snapshots
on tmpfs (`PAPERCLIP_ARCHIFY_SNAPSHOT_BASE_DIR`, for example
`/run/user/<uid>`): the memory limit then bounds disk writes, as described
above.

## Target-image prerequisites and risks (MON-1591)

The production Dockerfile stage installs the `bubblewrap` apt package with
no setuid bit and no added Linux capability: `bwrap` runs unprivileged,
relying on the kernel's unprivileged user namespaces (`CLONE_NEWUSER`),
exactly like any other unprivileged bwrap install. This is deliberately the
minimal change: it does not grant the image or its entrypoint any new
privilege, so it cannot by itself turn a confined run into an unconfined
one.

Two things follow from "unprivileged" that `checkArchifyExecutorAvailability`
cannot see in advance, and that an operator rolling this image out to a new
host should check:

- `isBwrapAvailable()` only runs `bwrap --version`, which needs no
  namespaces. A host whose kernel or LSM policy restricts unprivileged user
  namespaces for containers (for example Ubuntu's AppArmor userns
  restriction, or `kernel.unprivileged_userns_clone=0`) still answers
  `--version` successfully, so the availability check still passes — but the
  real sandboxed run can then fail inside `bwrap` itself before it ever
  execs the wrapped command. `runArchifyIsolatedExecutor` already treats any
  such bwrap failure as a failed run, never as a silently-unconfined one (it
  cannot invent a success), but that failure would surface as an ordinary
  run error, not as one of the refusal reasons above — an operator debugging
  "it always fails on this host" should check this first.
- cgroup v2 delegation (the "Operator requirement" section above) is a
  property of how the *process* is launched, not of the image: a plain
  `docker run` container does get its own cgroup v2 subtree with the
  `cpu`/`memory`/`pids` controllers already delegated to it by Docker. But
  the server does not run as the container's initial root process: the
  production image's entrypoint (`scripts/docker-entrypoint.sh`) drops to a
  non-root `node` user before `exec`ing the app, and that delegated
  subtree's cgroupfs files stay root-owned unless something re-owns them
  first — a non-root process can then never write
  `cgroup.subtree_control`/`cgroup.procs`, so every run refuses with
  `cgroup_delegation_unavailable` even though Docker did delegate the
  controllers (MON-1597). `scripts/docker-entrypoint.sh` closes this while
  still root, right before dropping privileges: it resolves its own cgroup
  path from `/proc/self/cgroup` and `chown -R`s that directory (and only
  that directory — nothing on the host, no other container's) to the
  `$PUID:$PGID` the app is about to run as, the same delegation a systemd
  unit with `Delegate=yes` performs for its own non-root main process. This
  adds no capability and does not touch `--privileged`/`--cap-add`. A
  deployment that further nests the server inside another cgroup scope
  (e.g. a sidecar supervisor, or a non-Docker-entrypoint launch path) needs
  the same chown (or an equivalent delegation) at that layer; without it,
  the same `cgroup_delegation_unavailable` refusal applies there too.

`scripts/archify/target-image-boot-smoke.sh`'s executor probe
(`server/scripts/archify-executor-image-probe.mjs`) is the CI proof for
this: it runs a throwaway fixture command through
`runArchifyIsolatedExecutor` inside the real built image and asserts the
fixture actually executed under isolation (a marker file written inside the
sandbox is observed afterward) and that the fixture's own network attempt
failed from inside the sandbox — not just that the call returned `ok:
true`. Since MON-1597, the CI job that runs this in `ARCHIFY_SMOKE_MODE=success`
(the default, `boot-smoke`) REQUIRES either that isolated-run branch, or
the one specific `cgroup_delegation_unavailable` refusal — confirmed by
diagnostics (commits e78b23d/9f5102c/e64400e, job
https://github.com/microvac-ai/microvac/actions/runs/48948137434/job/150548738654)
to be a structural property of GitHub-hosted `ubuntu-latest` runners
themselves, distinct from the chown/process-placement fixes above: those
fixes are necessary but not sufficient there, because the runner's own
container mounts cgroupfs read-only for its nested containers — even `mkdir`
under `/sys/fs/cgroup` as root fails with "Read-only file system", so
`cgroup.subtree_control` can never be written regardless of ownership. A
refusal for any OTHER reason is still a hard CI failure: that would be an
unexplained or different regression, not this understood limitation. A
separate job (`ARCHIFY_SMOKE_MODE=refusal`, `refusal-smoke`) deliberately
forces `bwrap_unavailable` and REQUIRES exactly that refusal, proving the
fail-closed branch still works without diluting the success job's
assertion — "on a host that cannot support the guarantees above, the
correct behavior is still to refuse, not to run unconfined" is proven by
that separate job, not by accepting either branch in the same one.

Proving the isolated-run branch itself in CI needs a runner where the
operator controls cgroup delegation (e.g. self-hosted, akin to a systemd
unit with `Delegate=yes`) rather than GitHub-hosted `ubuntu-latest`.
Provisioning one is a recurring-cost infrastructure decision; per the
product decision on MON-1623 (Takumi: the current Archify HTML-graph use
case does not execute the target app at all, so this mechanism is not on
the path to that deliverable), that investment is not authorized as of
MON-1597. The chown and PID-relocation fixes above remain correct and
necessary for any environment that does delegate cgroups (self-hosted
runner or a real deployment host).

Neither fix has automated regression coverage today, and that gap is
deliberate rather than an oversight: both read the real `/proc/self/cgroup`
of the host running the test (`own_cgroup_line` in
`scripts/docker-entrypoint.sh`, `ownCgroupPath()` in
`server/src/services/archify-executor.ts`), and the current
`docker-entrypoint.test.ts`/`archify-executor.test.ts` harnesses stub
commands via `PATH` but do not mock that file, so a test cannot force the
`0::/`, `0::<shared-slice>`, or no-cgroup-v2 branch independently of
whatever the test host happens to report. The safety guarantee does not
rest on this code path regardless: `acquireChildCgroup` always makes the
real kernel write to `cgroup.subtree_control` the authority (MON-1597
security review, MON-1626) — a leftover process from an incomplete
relocation, or a chown that silently failed, is still caught there and
produces a `cgroup_delegation_unavailable` refusal, never a silent
unconfined run. Adding that coverage would need an injectable cgroup-root
path in both the script and `resolveCgroupBaseDir()`; left for whoever
next touches this area, not required to close this ticket's security
review.

If a target deployment's host policy cannot support unprivileged user
namespaces for containers and that cannot change, the documented
alternative is an operator decision, not a change this module makes
silently: either grant the specific exception that policy requires (e.g. an
AppArmor profile allowing unprivileged user namespaces for this container),
or accept that `runArchifyIsolatedExecutor` will refuse on that host and the
caller (MON-1419/MON-1484's Archify integration) runs nothing there. No
change in this repository should add `--privileged`, extra capabilities, or
a setuid `bwrap` to work around this without that operator decision being
made explicitly and recorded.

## What is and is not kernel-enforced

Demonstrated on this host, under `systemd-run --user --scope -p
Delegate=yes` (the sandbox used to build this; see `archify-executor.test.ts`
for the exact assertions), with real bwrap-sandboxed processes:

- **Memory** (`memory.max`): a cgroup v2 hard limit. The kernel OOM-kills
  inside the cgroup itself, with no polling. Demonstrated: a process that
  exceeds the configured `memoryBytes` is killed (SIGKILL, exit 137),
  repeatedly, under bwrap.
- **Wall-clock duration**: enforced by this module's own timer, with no
  cgroup dependency at all. Demonstrated: a process killed well before its
  own (much longer) sleep/timeout would otherwise have finished.
- **No network reachability**: `--unshare-all` includes `--unshare-net` — a
  network namespace with no interfaces, not merely a denied allowlist.
  Demonstrated: a DNS/connect attempt from inside fails immediately.
- **Descendant reaping and fork-before-attach race**: the sandboxed process
  is moved into its dedicated cgroup *before* bwrap is `exec`'d at all
  (MON-1540): the child Node spawns is a tiny POSIX shell whose only action
  before `exec bwrap ...` is writing its own pid to `cgroup.procs`. Because
  nothing forks in that shell first, there is no window during which bwrap
  (or anything it forks) can exist outside the cgroup — closing the
  fork-before-attach race where the previous code called
  `spawn(bwrapCommand, ...)` directly and only moved its pid into the
  cgroup after `spawn()` returned, leaving any process bwrap forked before
  that move outside the cgroup's reach. Every process in the cgroup is
  stopped via one `cgroup.kill` write (kernel-atomic, recursive — not
  reliant on a process ever observing a signal, or on PID-namespace
  reaping) before the run's promise resolves, and `cgroup.procs` is polled
  empty (up to 5s) before the cgroup directory is removed; a read failure
  other than `ENOENT` (the cgroup directory itself gone) is never treated
  as "confirmed empty" (MON-1540). Demonstrated: a grandchild the sandboxed
  process itself never waited for is still confirmed gone before the run
  returns, and a fake-bwrap fixture that records its own `/proc/self/cgroup`
  as its first action observes it is already in the dedicated per-run
  cgroup, not the shared self-parking one. If that confirmation does not
  land within the window, `runArchifyIsolatedExecutor` resolves
  `ok: false, reason: "descendants_not_confirmed_stopped"` instead of
  `ok: true` (MON-1540, security review MON-1546 finding: this used to be
  silently discarded, with `run()` reporting `ok: true` unconditionally
  even past the 5s window and `descendantsConfirmedStopped: false` as a
  flag a caller had to remember to check). A caller only needs to check
  `ok`, the same as every other refusal, before assuming the process tree
  is gone and deleting data tied to the run.
- **Process-count** (`pids.max`): a cgroup v2 hard limit, written the same
  way `memory.max` is. The kernel refuses `fork()`/`clone()` once the
  cgroup's task count reaches it. Demonstrated: concurrent forks past the
  configured budget fail with `EAGAIN`, and `archify-executor.test.ts`'s
  maxProcesses test asserts the budget actually bites. The `memory.max`
  write is also followed by `memory.swap.max=0`: without it, the kernel can
  reclaim onto swap instead of OOM-killing once `memory.max` is hit,
  defeating `memoryBytes` as a hard bound on a host with swap enabled. Only
  `ENOENT` on that write is tolerated (no swap controller delegated, nothing
  to disable, no risk to begin with) — any other failure (e.g. a permission
  error) is fail-closed exactly like `memory.max`/`pids.max`, not silently
  swallowed as before (MON-1560). A failure to write any of the three
  removes the cgroup and refuses the run with `cgroup_delegation_unavailable`
  instead of running unconfined.
- **Asynchronous spawn errors**: an `"error"` event on the sandboxed
  process's `ChildProcess` (as opposed to a synchronous throw from
  `spawn()`) is caught and turned into an explicit `ok: false,
  reason: "bwrap_unavailable"` refusal, instead of an unhandled exception
  that would crash the server process (MON-1540).
- **Aggregate CPU-seconds** (`cpuSeconds`): *monitored*, not instantaneously
  capped — cgroup v2 has no absolute CPU-time-budget primitive (`cpu.max`
  is a rate limiter over a period, not a total budget), so this module
  polls `cpu.stat`'s `usage_usec` and kills once the configured budget is
  exceeded. Demonstrated once, cleanly, under a correctly delegated cgroup:
  a 1-second CPU budget killed a 10-second busy loop within ~4s (the test's
  `wallClockMs`), well before it would otherwise have finished. Every
  `cpu.stat` read failure (missing file, no `usage_usec` line, …) across the
  run sets the result's `cpuAccountingUnavailable: true` — previously
  silently indistinguishable from "legitimately under budget" (MON-1560);
  see the reliability gap below for why this matters.
- **Disk writes under `workspaceDir`** (`diskWriteBytes`, MON-1640): the
  executor mounts that exact host directory into the sandbox writable (the
  prerequisite this ticket closes for MON-1638), so what bounds writes to it
  depends on what actually backs it, resolved before any cgroup is touched
  (`resolveWorkspaceWriteBoundTarget`):
  - **tmpfs/ramfs**: vacuously bounded by `memoryBytes` above — writes are
    RAM, already hard-capped; no `io` controller or extra setup is needed or
    attempted.
  - **a real block device**: `io.max`'s `wbps` (write bytes/sec) is set on
    this run's own cgroup to `diskWriteBytes / (wallClockMs / 1000)` — a
    kernel rate limit, demonstrated with the same enforcement posture as
    `memory.max`/`pids.max` above: writing past the budget within the
    wall-clock window is not possible, not merely detected afterward. On
    top of it, `io.stat`'s `wbytes` is polled at `cpuPollIntervalMs` to kill
    the cgroup early once the budget is reached (best-effort, like the
    CPU-seconds monitor: a read failure here only degrades the early-kill
    signal, recorded as `diskAccountingUnavailable: true`; the `io.max` cap
    itself keeps holding regardless, unlike the CPU case which has no hard
    kernel cap).
  - **anything else** (overlayfs, procfs, NFS, an anonymous device, or
    `workspaceDir` not existing yet): no real block device to throttle —
    `disk_write_bound_unavailable` before spawning anything (fail-closed,
    no elevated privilege requested to get it).
  See `archify-executor.test.ts`'s "disk write bound" tests for the exact
  assertions; the end-to-end enforcement test reports "skipped, never
  passed" on a host that cannot set up a real block-device bound (same
  posture as every other test in this file on a host without cgroup v2
  delegation at all).

## Known reliability gaps (found while building this, not yet root-caused)

Signaling these honestly rather than overclaiming, per MON-1538's "signaler
les limites effectivement démontrées":

1. **CPU-seconds monitoring was not reliable across repeated bwrap
   invocations in one process's lifetime on this host.** A *second*
   bwrap-sandboxed process reusing the same delegated cgroup base
   sometimes reported near-zero `cpu.stat` usage for a command that
   provably burned CPU for seconds — while a plain (non-bwrap) child in the
   same cgroup tree accounted correctly every time. This looks like a
   bwrap/cgroup-namespace interaction (bwrap's `--unshare-all` implies
   `--unshare-cgroup`), not a logic bug in this module, but it was not
   isolated further. **Treat `cpuSeconds` as best-effort throttling, never
   as the sole bound on CPU, until this is root-caused on the real
   deployment target.** `wallClockMs` is the guarantee this module actually
   stands behind for runaway CPU.

This gap is visible in `archify-executor.test.ts`'s test names and
comments, and the test does not assert a guarantee this module does not
actually stand behind. The previously-listed `pids.max` reliability gap
(MON-1538) is resolved as of MON-1540: it was the fork-before-attach race
above letting bwrap's own setup forks escape the cgroup entirely before
anything counted them, not a bwrap/pids-accounting quirk — closing the
race made `pids.current` (and enforcement) correct from the first instant.

## CI

`.github/workflows/archify-executor-fixture-tests.yml` installs bubblewrap
on a GitHub-hosted `ubuntu-latest` runner, wraps the vitest invocation in
`systemd-run --user --scope -p Delegate=yes` (the same delegation idiom
documented above — without it, the runner's own process tree is not the
sole occupant of its cgroup, and every test in this file would report
`cgroup_delegation_unavailable` instead of exercising the real mechanism),
and runs `archify-executor.test.ts` directly with node (bypassing `pnpm
exec`, which interposes an extra wrapper process that would itself break
single-process delegation). This complements, and does not replace,
`archify-target-image-smoke.yml` (MON-1536, boot-only) and
`archify-trusted-root.test.ts` (MON-1497, host trust only, no sandboxing).

## Relationship to other Archify work

- `doc/archify-trusted-root.md` — the trust mechanism this module reuses
  (`getArchifyProcessIsolationBoundary`) for its own fail-closed gate.
- `doc/archify-target-image-smoke.md` — MON-1536's boot-only CI proof; does
  not exercise this module.
- `server/src/services/archify-snapshot.ts` / `archify-snapshot-store.ts` —
  the separate, already-shipped snapshot/workspace-copy mechanism (MON-1482
  / MON-1504 / MON-1506); `archify-snapshot-store.ts`'s
  `drainArchifySnapshotsGracefully()` now calls this module's
  `drainActiveArchifyExecutorRuns()` so an orderly shutdown waits for every
  in-flight run's descendants confirmed stopped before purging any tracked
  snapshot directory (MON-1560). This module does not otherwise change the
  snapshot store's cleanup/purge logic.
- MON-1419 / continuing MON-1483 (Takumi) — the caller that wires this
  module into `archify prepare` and owns the product behavior and the
  remaining open review findings (F1/F4/F5/F7 from MON-1504) that belong to
  that integration, not to this mechanism.
