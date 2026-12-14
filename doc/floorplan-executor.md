# Floorplan isolated executor (MON-1756)

## What this is

`server/src/services/floorplan-executor.ts` runs Floorplan's untrusted
generation step (the Floorplan CLI, under Claude Code or Codex, reading an
analyzed repository and calling an LLM to write `floorplan/`) under the
ordinary Microvac image profile, with the same CPU/memory/PIDs hard limits
and the same confirmed-descendants-stopped contract as
`archify-executor.ts`, but with one deliberately different network
guarantee: this run must reach exactly one LLM provider host, never
nothing and never anything else. See
`docs/microvac/adr/0034-floorplan-egress-isolation.md` for the accepted
decision and rejected alternatives.

Per `rules/module-boundaries.mdc`, this is a separate module from
`archify-executor.ts`, not a flag on it: "no network at all" (Archify) and
"network to exactly one allow-listed host" (Floorplan) are different
enough guarantees to document and test independently.

## Fail-closed, mirroring `archify-executor.ts`

`checkFloorplanExecutorAvailability()` returns `{ ok: true }` only if every
host-level guarantee below can actually be set up. `runFloorplanIsolatedExecutor`
additionally checks the one run-specific guarantee (the LLM provider
hostname resolves) before acquiring a cgroup. Refusal reasons:

| reason | meaning |
| --- | --- |
| `platform_unsupported` | Not Linux (bubblewrap + cgroup v2 + nftables are Linux-only). |
| `bwrap_unavailable` | `bwrap` is not runnable. |
| `cgroup_v2_unavailable` | cgroup v2 is not mounted, this process's own cgroup path could not be resolved, or this kernel's cgroup v2 does not expose `cgroup.kill` (Linux 5.14+). |
| `cgroup_delegation_unavailable` | cgroup v2 is present but `cpu`/`memory`/`pids` are not delegated to this process's cgroup — see `doc/archify-executor.md`'s identical "Operator requirement" section (this module reuses `cgroup-sandbox.ts`, the same self-relocation/delegation mechanics). |
| `egress_allowlist_unavailable` | This process cannot manage `nft` rules (no `CAP_NET_ADMIN`, not root, or `nft` is missing) — proven by a dry-run add-then-remove of a throwaway table, never by assuming. **New operator requirement**, in addition to the cgroup delegation Archify already requires: see below. |
| `llm_provider_unresolvable` | The `llmProviderHost` this run was given did not resolve via DNS (unset, typo'd, or a transient outage) — checked once, outside the sandbox, by `runFloorplanIsolatedExecutor` itself before acquiring a cgroup. Choosing *which* host is "this company's LLM provider" is the caller's job (Floorplan's own integration, MON-1743's follow-up tranche), not this module's — see the file header. |
| `descendants_not_confirmed_stopped` | Same contract as `archify-executor.ts`: `cgroup.kill` did not leave the cgroup confirmed empty within the 5s window. The run is reported failed, never succeeded with a flag to check. |

It never falls back to `--share-net` unrestricted when the allowlist
cannot be set up, and never falls back to `--unshare-net` either (Floorplan
cannot produce a report offline at all — see ADR 0034's rejected
alternatives).

## Operator requirement: `CAP_NET_ADMIN`, in addition to cgroup delegation

Everything `doc/archify-executor.md`'s "Operator requirement: cgroup
delegation" section says about delegating `cpu`/`memory`/`pids` to this
process's cgroup applies here unchanged (this module reuses the exact same
`cgroup-sandbox.ts` primitives — self-relocation, `acquireChildCgroup`,
`killCgroupAndWait`, …).

**New requirement specific to Floorplan:** the server process also needs
`CAP_NET_ADMIN` (or to run as a user able to manage `nft` for the `inet`
family) to install and remove the per-run egress allowlist rules. Without
it, `checkFloorplanExecutorAvailability` fails with
`egress_allowlist_unavailable` and every Floorplan generation refuses — it
never silently runs with `--share-net` unrestricted. Archify is unaffected
either way: `archify-executor.ts` never touches `nft`.

## How the egress allowlist works

Before the sandboxed process is ever `exec`'d, the host process (never the
sandbox):

1. Resolves `llmProviderHost` via a single DNS lookup
   (`node:dns/promises`'s `lookup`, `{ all: true }`) to its current IP
   address(es). DNS is never allowed inside the sandbox at all — only the
   resulting IP(s) are ever allow-listed, so the sandboxed process has no
   way to resolve or reach any other name or address (ADR 0034's rejected
   "allow DNS, filter by IP after resolution" alternative).
2. Ensures a persistent `inet floorplan_egress` table exists, with one
   `egress` chain hooked at `output`, default policy `accept` (so nothing
   *outside* this run's own cgroup is ever affected by this table
   existing — `nft add table`/`nft add chain` are both idempotent, safe to
   call before every run).
3. Installs, scoped to this run's own cgroup v2 path via `socket cgroupv2
   level 2 "<cgroup path>"`: an ALLOW rule for the resolved IP(s) on
   `llmProviderPort` (default 443), followed by a catch-all DROP rule for
   the same cgroup path. Order matters and is sufficient: a packet from
   this cgroup to the allowed destination matches the ALLOW rule first
   (added earlier in the chain) and is accepted, terminating; anything
   else from this cgroup falls through to the DROP rule.
4. Both rules are added with `nft --echo --handle` so their exact rule
   handles are captured, and removed by those handles — never by
   re-deriving a match — in the same teardown step that already confirms
   the cgroup empty and removes its directory (`removeEgressAllowlistRule`,
   called from the same path as `removeCgroupDirectory`). A leftover rule
   can therefore never affect a later run: it only ever matched this one
   run's own (now-removed) cgroup path.

`bwrap` itself runs with `--share-net` (it has no partial-network-namespace
mode); the restriction above is enforced entirely outside bubblewrap, at
the kernel, independent of bubblewrap's own namespace mechanics.

## What is and is not kernel-enforced

Same posture as `archify-executor.ts` for memory/PIDs/wall-clock/descendant
reaping (see `doc/archify-executor.md`'s identical section — this module
shares every one of those mechanics via `cgroup-sandbox.ts`). The one new
guarantee:

- **Egress restricted to exactly one allow-listed host:IP:port** — a
  kernel-level `nft` DROP/ACCEPT decision at the `output` hook, matched by
  cgroup v2 path, not a userspace proxy or DNS-only filter. Demonstrated in
  `floorplan-executor.test.ts`'s "sandboxed network reachability" suite
  (criteria a/b): a sandboxed process reaches an allow-listed loopback
  address and a DNS lookup from inside the sandbox fails, while a
  second, non-allow-listed loopback port on the same host is unreachable
  from the same run.
- **Aggregate CPU-seconds** is monitored, not kernel-capped — identical
  caveat to `archify-executor.ts`.
- This module does not implement `archify-executor.ts`'s disk-write-bound
  guarantee (MON-1640): that guarantee is orthogonal to network isolation
  and out of this ticket's scope; a caller needing it should bound
  `workspaceDir` the same way Archify's integration does, independently.

## Target-image prerequisites

Everything in `doc/archify-executor.md`'s "Target-image prerequisites and
risks" section about `bwrap` and cgroup delegation applies unchanged. In
addition, the target image (or its host) must grant the server process
`CAP_NET_ADMIN` for `nft` management; this is a distinct capability from
anything `bwrap` itself needs (bwrap's own unprivileged-userns install is
untouched by this requirement). No change in this repository should add
`--privileged`, extra capabilities, or a setuid binary to work around a
missing `CAP_NET_ADMIN` without that operator decision being made
explicitly and recorded — the correct behavior on a host that cannot
support it is `egress_allowlist_unavailable`, not an unconfined run.

`.github/workflows/floorplan-executor-fixture-tests.yml` is the CI path
that exercises the enforcement branches for real, on a runner that
delegates cgroup v2 (`systemd-run --user --scope -p Delegate=yes`, the same
idiom `archify-executor-fixture-tests.yml` uses) and grants `CAP_NET_ADMIN`
to the test process. `floorplan-executor.test.ts`'s enforcement suites are
gated on `checkFloorplanExecutorAvailability()` and reported skipped, never
passed, on a host that cannot provide every guarantee (e.g. ordinary
GitHub-hosted CI, most dev containers).
