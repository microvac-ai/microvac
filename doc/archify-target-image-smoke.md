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
  is read, written, or required.
- `.github/workflows/archify-target-image-smoke.yml`: runs that script on a
  GitHub-hosted `ubuntu-latest` runner, which has a working, unrestricted
  Docker daemon. Triggers: `workflow_dispatch` (on demand) and
  `pull_request`/`push` to `rc`/`main` scoped to the Dockerfile, the
  entrypoint, this script, this workflow, and `archify-trusted-root.ts`.

## What this does NOT prove

A green run proves the target image builds and boots under its ordinary
security profile. It does not qualify Archify's process-isolation boundary:
that a container is the real confinement boundary for Archify's CLI run is a
separate, additional test (spawning `archify prepare` inside the already
booted container and asserting the isolation holds or the run refuses) that
MON-1483 still owns. Do not cite a green run of this script or workflow as
isolation qualification.

## Running it where a real Docker daemon is available

```sh
scripts/archify/target-image-boot-smoke.sh
```

Optional env vars: `SMOKE_PORT` (fixed host port instead of an ephemeral
one), `SMOKE_TIMEOUT_SECONDS` (health-check deadline, default 300s; the image
build itself is not bounded by this script).

The same command runs identically in CI
(`.github/workflows/archify-target-image-smoke.yml`, job `boot-smoke`) and on
any host where the operator's user already has working Docker access —
nothing in the script is CI-specific.
