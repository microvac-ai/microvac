# Archify target-image boot smoke (MON-1536)

## Why this exists

[MON-1483](https://github.com/microvac-ai/microvac) ("Archify 2/3: exécution
isolée, fail-closed sur l'image cible") needs to run Archify's CLI inside the
Microvac target image and verify its process isolation is effective. Doing
that needs a Docker daemon that can build and start that image.

The MON-1483 worktree (and the ordinary dev sandbox this repository runs in)
has neither:

- `docker build`/`docker run` get `permission denied while trying to connect
  to the docker API at unix:///var/run/docker.sock` — the sandbox user is not
  in the `docker` group and is not meant to be added to it (that would be a
  silent privilege escalation on a shared host, which is out of scope here).
- `podman` and `buildah` are not installed.

This is a platform/CI gap, not an Archify design gap, so it is scoped
separately from MON-1483 and MON-1449's confinement work.

## What this provides

- `scripts/archify/target-image-boot-smoke.sh`: builds the real Dockerfile's
  `production` target with its default (non-root) `USER_UID`/`USER_GID`, then
  starts the container with no `--privileged`, no added capabilities, no
  `docker.sock` mount and no host networking — the same restrictions the
  image runs under in a normal deployment — and waits for `/api/health` to
  report `"status":"ok"`. It uses a fixture company UUID and a throwaway
  `PAPERCLIP_ARCHIFY_TRUSTED_ROOTS` entry pointing at an empty, newly created
  directory, and a `BETTER_AUTH_SECRET` generated fresh per run with
  `openssl rand -hex 32`: no real company, credential, or production secret
  is read, written, or required. It then runs two probes inside the booted
  container (`docker exec`, no extra privilege):
  - `server/dist-runtime/archify-prepare-image-probe.mjs` (MON-1483): goes
    through the real `runArchifyPrepare()` wiring and a trusted-root
    snapshot.
  - `server/dist-runtime/archify-executor-image-probe.mjs` (MON-1591): calls
    `runArchifyIsolatedExecutor()` directly on a throwaway fixture command
    and asserts the isolation guarantees themselves — the fixture process
    actually ran inside the sandbox, and its own network connection attempt
    failed from inside it — not just `ok: true`. See that script's header
    for why `ok: true` alone is not sufficient proof on this image.
- `.github/workflows/archify-target-image-smoke.yml`: runs the script above
  on a GitHub-hosted `ubuntu-latest` runner, which has a working,
  unrestricted Docker daemon, as two jobs (MON-1597):
  - `boot-smoke` (the script's default `ARCHIFY_SMOKE_MODE=success`):
    REQUIRES either the executor probe's isolated-run branch — `ok:true`,
    the fixture's marker observed, its network attempt failed from inside
    the sandbox — or the one documented `cgroup_delegation_unavailable`
    refusal. That specific reason is a confirmed structural limitation of
    GitHub-hosted `ubuntu-latest` runners (cgroupfs mounted read-only for
    their own nested containers — see "What this does NOT prove" below and
    `doc/archify-executor.md`), not a bug in this repo's code: five
    successive fixes (chown scoping, resource-limit delegation, full PID
    relocation) and two diagnostic dumps confirmed it is unrelated to
    permission or process placement. Any OTHER refusal reason still fails
    this job hard — this is the real gap MON-1597 was filed to close: the
    job used to accept any refusal with no explanation at all; it now
    accepts only this one precise, documented one.
  - `refusal-smoke` (`ARCHIFY_SMOKE_MODE=refusal`): deliberately forces
    `bwrap_unavailable` (an unresolvable
    `PAPERCLIP_ARCHIFY_EXECUTOR_BWRAP_COMMAND`) and REQUIRES exactly that
    refusal, kept separate from `boot-smoke` so its success assertion is
    never diluted.
  Triggers: `workflow_dispatch` (on demand) and `pull_request`/`push` to
  `rc`/`main` scoped to the Dockerfile, the entrypoint, this script, this
  workflow, and `archify-trusted-root.ts`.

## What this does NOT prove

A green run of `boot-smoke` proves the target image builds and boots under
its ordinary security profile, and that the isolated-executor probe
(MON-1591) either actually ran its fixture command isolated on this exact
image/runner — markerObserved, networkAttemptFailed, not merely `ok: true`
— or refused with the one documented, confirmed-structural
`cgroup_delegation_unavailable` reason (see below). Any other refusal
reason is still a hard failure of `boot-smoke` (MON-1597: the gap this file
used to document — both branches silently accepted with no distinction at
all — is closed; a regression that made isolation refuse for an
unrecognized, unexplained reason would fail CI). The sibling
`refusal-smoke` job proves the complementary fail-closed guarantee still
holds under a deliberately forced unavailable condition. The `archify
prepare` probe (MON-1483) still accepts either branch, since it checks
wiring/trusted-root behavior, not the isolation mechanism itself.

Neither job qualifies Archify's product integration itself
(the real `archify` CLI, MON-1419/MON-1484, owned by Takumi) or every
limits/cleanup guarantee `doc/archify-executor.md` documents (those have
their own fixture-based tests in
`.github/workflows/archify-executor-fixture-tests.yml`, run directly on the
GitHub-hosted runner rather than inside this image). It also does not
qualify any particular *deployment's* kernel/LSM policy: this smoke test
runs on GitHub's `ubuntu-latest` runner, not on the production host.

GitHub-hosted `ubuntu-latest` runners are now confirmed (MON-1597,
diagnostics on commits e78b23d/9f5102c/e64400e, job
https://github.com/microvac-ai/microvac/actions/runs/48948137434/job/150548738654)
to mount cgroupfs read-only for their own nested containers
(`system.slice/hosted-compute-agent.service`): even as root inside the
container, `mkdir` under `/sys/fs/cgroup` fails with "Read-only file
system", so `cgroup.subtree_control` can never be delegated there,
regardless of file ownership or process placement — both already fixed and
verified correct here and in `archify-executor.ts`. This means the isolated
execution path is **not** expected to succeed on this runner today, and a
`cgroup_delegation_unavailable` refusal there is the normal, documented
outcome, not a regression. Proving the isolated-run branch itself therefore
requires a different runner with real cgroup v2 delegation (for example a
self-hosted runner on a host where the operator controls cgroup
delegation, akin to a systemd unit with `Delegate=yes`); provisioning one is
a recurring-cost infrastructure decision, and per the product decision on
[MON-1623](https://github.com/microvac-ai/microvac) (Takumi: the current
Archify HTML-graph use case does not execute the target app at all), that
investment is not authorized as of this change. Do not cite a green run of
this workflow as proof that isolated execution works on GitHub-hosted
runners; it currently proves only that it refuses for the one precise,
understood reason instead of silently running unconfined or failing for an
unrelated one. A host that does support real cgroup delegation should
still expect the isolated-run branch to hold there; `cgroup_delegation_unavailable`
is accepted only as the GitHub-hosted-runner-specific limitation it is
confirmed to be, not as a blanket acceptance of any refusal everywhere.

## Running it where a real Docker daemon is available

```sh
scripts/archify/target-image-boot-smoke.sh
```

Optional env vars: `SMOKE_PORT` (fixed host port instead of an ephemeral
one), `SMOKE_TIMEOUT_SECONDS` (health-check deadline, default 300s; the image
build itself is not bounded by this script), `ARCHIFY_SMOKE_MODE`
(`success`, the default, or `refusal` — see above).

The same command runs identically in CI
(`.github/workflows/archify-target-image-smoke.yml`, job `boot-smoke`) and on
any host where the operator's user already has working Docker access —
nothing in the script is CI-specific.
