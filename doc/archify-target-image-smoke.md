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
    REQUIRES the executor probe's isolated-run branch — `ok:true`, the
    fixture's marker observed, its network attempt failed from inside the
    sandbox. A fail-closed refusal now fails this job.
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
(MON-1591) actually ran its fixture command isolated on this exact
image/runner — not merely that the call returned `ok: true` (MON-1597: a
fail-closed refusal from that probe is now a hard failure of `boot-smoke`,
not an accepted outcome, closing the gap this file used to document here:
both branches used to be silently accepted, so a regression that made
isolation always refuse would not have failed CI). The sibling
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
runs on GitHub's `ubuntu-latest` runner, not on the production host; an
operator rolling out a new target-image version should expect the
isolated-run branch to keep holding, but a host whose kernel or LSM
(AppArmor, etc.) restricts unprivileged user namespaces for containers can
legitimately make the same image refuse instead — see
`doc/archify-executor.md`'s "Operator requirement" and MON-1591 sections for
what to check on that host. A real such host would make `boot-smoke` fail
(its own host — GitHub's `ubuntu-latest` runner — is expected to support
isolation, so a refusal there is correctly treated as a regression, not a
legitimate deployment-host variation). Do not cite a green run of this
script or workflow as a guarantee that every deployment target can run
isolated; it only proves this one GitHub-hosted runner and this image can.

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
