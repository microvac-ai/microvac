# 34. Floorplan's sandbox keeps a kernel-enforced, per-run LLM-only egress allowlist

- Status: abandoned
- Date: 2026-12-14
- Source: MON-1754 (sous-tranche 2/3 de MON-1743)
- Abandoned: 2026-12-14, by MON-1763. The MON-1743 isolated-executor branch for
  Floorplan was cancelled: Antoine's request was a thin plugin that runs the
  real, unmodified Floorplan tool in a disposable git worktree, same trust
  model as running it yourself (skill `third-party-tool-integration`), not a
  sandboxed executor with a kernel-enforced egress allowlist. No
  `floorplan-executor.ts` was ever built from this ADR; nothing here is live.
  See MON-1763 for the shipped integration.

## Context

Archify's isolated executor (`archify-executor.ts`, `doc/archify-executor.md`) runs the
analyzed repository fully offline: `bwrap --unshare-net` gives the sandboxed process a
fresh network namespace with no interfaces, so a DNS/connect attempt fails immediately.
That guarantee is demonstrated in `archify-executor.test.ts` and is why Archify's own
isolation story needs no egress policy at all.

Floorplan cannot reuse that guarantee as-is: the Floorplan CLI, run under Claude Code or
Codex inside the sandbox, calls an LLM to read the code and write `floorplan/`. A fully
offline sandbox always refuses, defeating the ticket. At the same time, the snapshot being
analyzed belongs to one company; nothing sandboxed may reach another company's LLM
provider, another client's credentials, or any host besides the one LLM endpoint this run
is authorized to use. `--share-net` (the sandbox joining the host's own network namespace,
unrestricted) would give a compromised or malicious analyzed repository + agent process
reachability to anything the host itself can reach — no isolation between companies'
provider configs, no bound on exfiltration.

The host already manages one guarantee this decision can reuse: every run gets a
dedicated, delegated cgroup v2 path before the sandboxed process executes
(`archify-executor.ts`'s `acquireChildCgroup`), used today to bound CPU, memory and PIDs,
and confirmed empty before the directory is removed. `nft`/`iptables` are present on the
target image (`nftables v1.1.6` verified on the current host); nftables can match a
packet's egress rule against the originating process's cgroup v2 path
(`socket cgroupv2 level <n> "<path>"`), independent of bubblewrap's own namespace
mechanics. No new host tool needs installing for this (unlike `pasta`/`slirp4netns`,
neither present on the target image today — adding either would be an undocumented
target-image change out of this ticket's scope, mirroring the MON-1591 bubblewrap install
as its own separate, deliberate decision).

## Decision

- Floorplan's executor (a distinct `floorplan-executor.ts`, not a flag on
  `archify-executor.ts`: the two guarantees — "no network at all" vs. "network to exactly
  one allow-listed host" — are different enough to document and test independently,
  per `rules/module-boundaries.mdc`) runs the sandboxed process with `--share-net`
  (bubblewrap does not support a partial network namespace; the restriction is enforced
  outside bubblewrap, at the kernel, as below), inside the same per-run delegated cgroup
  `archify-executor.ts` already creates.
- Before the sandboxed process is exec'd, the host process (never the sandbox) resolves
  the single LLM provider host configured for the calling company and its current IP
  address(es), and installs an `nft` rule scoped to that run's cgroup path: DROP every
  outbound packet from that cgroup except to the resolved IP(s) on the provider's port
  (typically 443). DNS is **not** allowed inside the sandbox at all — the host resolves
  the hostname once, outside the sandbox, and only the resulting IP(s) are allow-listed;
  the sandboxed process has no way to resolve or reach any other name or address. The
  rule is removed in the same teardown step that already confirms the cgroup empty and
  removes its directory, so a run leaves no residual allowlist behind.
- `checkFloorplanExecutorAvailability()` (mirroring `checkArchifyExecutorAvailability`)
  additionally verifies, with a dry-run add-then-remove of a throwaway `nft` rule, that
  the server process actually has the capability (`CAP_NET_ADMIN`, or being root — neither
  assumed) to manage these rules on this host. If that check fails, or if the company has
  no single resolvable LLM provider host configured, the run refuses
  (`egress_allowlist_unavailable` / `llm_provider_unresolvable`) before anything is
  spawned — it never falls back to unrestricted `--share-net`. This is the same
  fail-closed contract `archify-trusted-root.ts` and `archify-executor.ts` already use:
  a claimed guarantee that cannot be set up stops the whole call, it is never traded away
  for availability (see MON-1640's `disk_write_bound_unavailable` precedent).
- The company's LLM credential is injected only as an environment variable on the
  sandboxed process, resolved from that company's own configuration — never written into
  the analyzed snapshot, never logged, and (like every other Floorplan-written artifact)
  never committed back to the repository.
- New operator requirement, documented alongside the existing cgroup-delegation one in
  `doc/archify-executor.md`'s sibling doc for Floorplan: the server process needs
  `CAP_NET_ADMIN` (or run as a user able to manage `nft` for the `inet` family) in
  addition to the cgroup delegation Archify already requires. Without it, every Floorplan
  generation refuses with `egress_allowlist_unavailable`; Archify is unaffected, since it
  never touches `nft`.

## Alternatives rejected

- **`--unshare-net` (Archify's own mechanism), unchanged.** Floorplan cannot produce a
  report without reaching an LLM; every run would refuse, which is not a report Floorplan
  can ever produce — this is the one case fail-closed is the wrong answer, because the
  feature has no fallback path.
- **`--share-net` with no further restriction.** No boundary between companies' provider
  credentials and no bound on what a compromised agent process or a malicious analyzed
  repository could reach or exfiltrate to.
- **A loopback-bridging rootless network namespace (`pasta`/`slirp4netns`) plus a
  host-side forward proxy.** Technically the cleaner design (zero kernel-level firewall
  rules; the sandbox simply has no route to anything but the proxy it is handed), but
  neither tool is installed on the target image today. Installing one is a deliberate,
  separate target-image decision (as bubblewrap's own install was, MON-1591), not bundled
  into this ticket's scope. Left as a future replacement for the `nft` mechanism above if
  that operator cost is later judged worthwhile; the refusal contract (fail-closed when
  the guarantee cannot be set up) does not change either way.
- **Allow DNS inside the sandbox, filter only by destination IP after resolution.** A
  sandboxed process could resolve a different name to an IP it then reuses, or use
  DNS-over-HTTPS to the one allow-listed host's IP range to resolve anything, if the
  provider's IP ranges are broad. Resolving the hostname once, outside the sandbox, and
  allow-listing only the resulting IP(s) removes the sandbox's ability to perform any
  resolution at all, closing that gap.

## Consequences

- A new operator requirement (`CAP_NET_ADMIN` for the server process) is needed before
  any Floorplan generation can succeed; its absence is a documented, fail-closed refusal
  reason (`egress_allowlist_unavailable`), never a silent unconfined run — consistent with
  every other guarantee this codebase already refuses on rather than degrades.
- `floorplan-executor.ts` is new code, sharing `archify-executor.ts`'s cgroup
  creation/teardown helpers where they are guarantee-agnostic (CPU/memory/PIDs bounds,
  descendant-confirmed-stopped kill) but owning its own network decision independently,
  per `rules/module-boundaries.mdc`.
- The egress allowlist is per-run and per-company: two concurrent Floorplan runs for two
  different companies get two independent cgroups and two independent `nft` rules, each
  scoped to only that company's own configured provider host.
