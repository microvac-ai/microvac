#!/usr/bin/env bash
# Builds the Microvac target image (same Dockerfile shipped to production)
# and starts it under its ordinary security profile: default (non-root) UID,
# no --privileged, no capability additions, no docker.sock mount, no host
# network. Then waits for /api/health to report "ok".
#
# This proves the target image builds and boots reproducibly, AND (MON-1483)
# that calling into the real `runArchifyPrepare()` wiring from inside this
# exact image never falls back to an unconfined `archify prepare`: it either
# runs isolated or refuses with an explicit fail-closed reason. That probe
# keeps accepting either branch: it is a wiring/trusted-root check
# (MON-1483, Takumi's integration), not a proof of the isolation mechanism
# itself.
#
# The lower-level executor probe below (MON-1591,
# server/scripts/archify-executor-image-probe.mjs) is the one this script's
# ARCHIFY_SMOKE_MODE actually governs (MON-1597):
#   - ARCHIFY_SMOKE_MODE=success (default): bubblewrap is installed and
#     untouched, and this script REQUIRES either the isolated-run branch
#     (ok:true, markerObserved, networkAttemptFailed) or the one documented
#     cgroup_delegation_unavailable refusal — confirmed by diagnostics
#     (MON-1597, commits e78b23d/9f5102c/e64400e) to be a structural
#     limitation of GitHub-hosted ubuntu-latest runners (cgroupfs mounted
#     read-only for nested containers there), not a permission or placement
#     bug in this repo's code. Any OTHER refusal reason is still a hard CI
#     failure, since that would be an unexplained or different regression —
#     this is the actual proof doc/archify-target-image-smoke.md:50-69 used
#     to say this script could not give (both outcomes used to be accepted
#     with no distinction at all).
#   - ARCHIFY_SMOKE_MODE=refusal: the container is started with
#     PAPERCLIP_ARCHIFY_EXECUTOR_BWRAP_COMMAND pointed at a path that does
#     not exist, deterministically forcing `bwrap_unavailable`. This script
#     then REQUIRES the refusal branch with exactly that reason: an
#     unexpected `ok: true` here would mean the executor silently ran
#     unconfined instead of refusing, which is a hard CI failure. This is
#     the refusal test kept separate per MON-1597 ("garder séparément les
#     tests de refus"), run as its own CI job
#     (.github/workflows/archify-target-image-smoke.yml's refusal-smoke).
# A crash, a hang, or a probe result shaped like neither `{ok:true,...}` nor
# `{ok:false,reason,...}` is always a hard failure in both modes.
#
# Context: MON-1536. The MON-1483 worktree gets permission denied on
# /var/run/docker.sock and has no podman/buildah, so it cannot build or start
# this image locally. This script needs a real, unrestricted Docker daemon
# (a GitHub Actions ubuntu-latest runner has one; a host where the operator's
# user is already in the `docker` group does too) and is meant to run there,
# in CI or in an explicitly authorized non-production environment — never by
# granting broader docker access to an existing restricted worktree.
#
# No secret is read, written, or required. BETTER_AUTH_SECRET is a
# server-session-signing value the app always requires at boot; this script
# generates a fresh throwaway one per run with `openssl rand`, scoped to the
# ephemeral container, never persisted or logged.
#
# Usage: scripts/archify/target-image-boot-smoke.sh [image-tag]
# Env:
#   SMOKE_TIMEOUT_SECONDS   health-check deadline (default 300; the target
#                           image build itself is unbounded by this script)
#   SMOKE_PORT              host port to publish (default: a free ephemeral port)
#   ARCHIFY_SMOKE_MODE      "success" (default) or "refusal" — see above
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$repo_root"

image_tag="${1:-microvac-archify-target-image-smoke:local}"
timeout_seconds="${SMOKE_TIMEOUT_SECONDS:-300}"
archify_smoke_mode="${ARCHIFY_SMOKE_MODE:-success}"
case "$archify_smoke_mode" in
  success|refusal) ;;
  *)
    echo "FAIL: ARCHIFY_SMOKE_MODE must be 'success' or 'refusal', got '$archify_smoke_mode'" >&2
    exit 1
    ;;
esac
echo "== mode: $archify_smoke_mode =="
container_name="archify-target-image-smoke-$$"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/archify-target-image-smoke.XXXXXX")"
fixture_root="$scratch/fixture-root"
mkdir -p "$fixture_root"
echo "fixture file, no secrets, written only for this run" > "$fixture_root/README.md"

# A syntactically valid but inert fixture company id and trusted-root map:
# proves the image boots with Archify's trusted-root config parsed and the
# process-isolation boundary attested, without touching any real company.
fixture_company_id="00000000-0000-4000-8000-000000000000"
port="${SMOKE_PORT:-$(node -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();})')}"

cleanup() {
  docker rm -f "$container_name" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT

echo "== building target image (Dockerfile, production target, ordinary UID/GID) =="
docker build \
  --target production \
  --build-arg USER_UID=1000 \
  --build-arg USER_GID=1000 \
  -t "$image_tag" \
  "$repo_root"

image_id="$(docker image inspect --format '{{.Id}}' "$image_tag")"
echo "built image: $image_tag ($image_id)"

auth_secret="$(openssl rand -hex 32)"

echo "== starting container under its ordinary security profile =="
# No --privileged, no --cap-add, no --user override, no docker.sock mount,
# no --network host: the container runs exactly as its own entrypoint and
# default USER_UID/USER_GID (1000) would in a normal deployment.
#
# --memory/--cpus/--pids-limit are not a security hardening add-on here:
# cgroup v2 with the default (private) cgroup namespace only exposes a
# controller inside the container's own cgroup.controllers when Docker
# enabled that controller for this container on the host side, which Docker
# does only when a matching resource flag was given. Without them,
# cgroup.controllers inside the container has no cpu/memory/pids to
# delegate at all -- not a permission problem chown can fix -- and the
# Archify executor probe correctly refuses with
# cgroup_delegation_unavailable regardless of ownership. These limits are
# generous relative to this fixture server's actual footprint, so they are
# not expected to affect the boot or the probe itself.
bwrap_override_args=()
if [ "$archify_smoke_mode" = "refusal" ]; then
  # No such path exists anywhere, in the container or on the host: this
  # makes isBwrapAvailable()'s execFileSync throw ENOENT deterministically,
  # forcing bwrap_unavailable without touching the image's real bubblewrap
  # install or weakening any guarantee it ships.
  bwrap_override_args=(-e "PAPERCLIP_ARCHIFY_EXECUTOR_BWRAP_COMMAND=/nonexistent/archify-smoke-no-bwrap")
fi
docker run -d \
  --name "$container_name" \
  --memory=1g \
  --cpus=2 \
  --pids-limit=512 \
  -p "127.0.0.1:${port}:3100" \
  -v "$fixture_root:/archify-fixture-root:ro" \
  -e HOST=0.0.0.0 \
  -e PORT=3100 \
  -e SERVE_UI=false \
  -e NODE_ENV=production \
  -e BETTER_AUTH_SECRET="$auth_secret" \
  -e PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY=dedicated_container_per_company \
  -e PAPERCLIP_ARCHIFY_TRUSTED_ROOTS="{\"${fixture_company_id}\":\"/archify-fixture-root\"}" \
  "${bwrap_override_args[@]}" \
  "$image_tag" >/dev/null

deadline=$(( $(date +%s) + timeout_seconds ))
body=""
while [ "$(date +%s)" -lt "$deadline" ]; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$container_name" 2>/dev/null)" != "true" ]; then
    echo "FAIL: container exited before becoming ready" >&2
    docker logs "$container_name" >&2 || true
    exit 1
  fi
  body="$(curl -fsS --max-time 2 "http://127.0.0.1:${port}/api/health" 2>/dev/null || true)"
  if printf '%s' "$body" | grep -q '"status":"ok"'; then
    echo "== boot smoke ok =="
    echo "image: $image_tag"
    echo "image id: $image_id"
    echo "source commit: $(git rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "container: $container_name"
    echo "health response: $body"
    break
  fi
  sleep 0.5
done

if ! printf '%s' "$body" | grep -q '"status":"ok"'; then
  echo "FAIL: /api/health did not report ok within ${timeout_seconds}s" >&2
  echo "last response: ${body:-<none>}" >&2
  docker logs "$container_name" >&2 || true
  exit 1
fi

echo "== entrypoint logs (unconditional; not otherwise captured on the success path) =="
# docker-entrypoint.sh's own chown-vs-skip decision (MON-1597) only ever
# reached stderr on a failed boot (the two docker logs dumps above); on the
# success path those lines were silently discarded. Dump them every time so
# "delegated own cgroup" vs "could not chown own cgroup" is ground truth,
# not inferred from a later probe refusal.
docker logs "$container_name" 2>&1 | grep -i cgroup || echo "(no cgroup-related entrypoint log line found)"

echo "== cgroup diagnostics (read-only, no behavior change) =="
# Ground truth for the cgroup_delegation_unavailable refusal seen on this
# runner even with --memory/--cpus/--pids-limit set (MON-1597): dumps what
# the container's own cgroup v2 view actually looks like, so the next step
# is based on what the kernel/runner report instead of another guess.
docker exec "$container_name" sh -c '
  echo "own cgroup path: $(cat /proc/self/cgroup 2>&1)";
  echo "cgroup.controllers (this cgroup, available to delegate further): $(cat /sys/fs/cgroup/cgroup.controllers 2>&1)";
  echo "cgroup.subtree_control (already enabled for children): $(cat /sys/fs/cgroup/cgroup.subtree_control 2>&1)";
  echo "cgroup.procs (processes directly in this cgroup): $(cat /sys/fs/cgroup/cgroup.procs 2>&1 | tr "\n" " ")";
  echo "uid/gid: $(id)";
  echo "ownership of /sys/fs/cgroup and its key files: $(stat -c "%n %U:%G" /sys/fs/cgroup /sys/fs/cgroup/cgroup.procs /sys/fs/cgroup/cgroup.subtree_control 2>&1 | tr "\n" " | ")";
' || true
# Reproduce the exact write the probe performs, as the same non-root user,
# to capture the real errno/message instead of the probes generic
# cgroup_delegation_unavailable string.
docker exec --user node "$container_name" sh -c '
  if mkdir -p /sys/fs/cgroup/diag-mkdir-test 2>/tmp/diag-mkdir.err; then
    echo "as node: mkdir child cgroup: ok";
  else
    echo "as node: mkdir child cgroup: FAILED: $(cat /tmp/diag-mkdir.err)";
  fi;
  if printf "+memory +cpu +pids" > /sys/fs/cgroup/cgroup.subtree_control 2>/tmp/diag-subtree.err; then
    echo "as node: enable subtree_control: ok";
  else
    echo "as node: enable subtree_control: FAILED: $(cat /tmp/diag-subtree.err)";
  fi;
  rmdir /sys/fs/cgroup/diag-mkdir-test 2>/dev/null || true;
' || true

echo "== running the Archify prepare image probe (MON-1483) =="
# Real `runArchifyPrepare()`, no mocks, inside the exact image under test.
# `checkArchifyExecutorAvailability()` runs before anything else, so the
# fixture company id need not resolve to any real trusted root for this
# probe to reach a verdict either way.
probe_output="$(docker exec "$container_name" node server/dist-runtime/archify-prepare-image-probe.mjs "$fixture_company_id")"
echo "probe output: $probe_output"

probe_ok="$(printf '%s' "$probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(typeof r.ok==="boolean"?String(r.ok):"invalid");}catch{process.stdout.write("invalid");}});')"

case "$probe_ok" in
  true)
    echo "== probe ran isolated: isolation is available on this image =="
    ;;
  false)
    probe_reason="$(printf '%s' "$probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(String(r.reason||""));}catch{process.stdout.write("");}});')"
    echo "== probe refused fail-closed: reason=$probe_reason =="
    if [ -z "$probe_reason" ]; then
      echo "FAIL: probe reported ok:false with no refusal reason — this is not a recognized fail-closed shape" >&2
      exit 1
    fi
    ;;
  *)
    echo "FAIL: probe output is neither {ok:true,...} nor {ok:false,reason,...} — got: $probe_output" >&2
    exit 1
    ;;
esac

echo "== archify prepare image probe ok =="

echo "== running the Archify isolated-executor image probe (MON-1591) =="
# Lower-level than the probe above: runs a throwaway fixture command
# directly through runArchifyIsolatedExecutor (no archify CLI, no
# trusted-root snapshot), so it can assert the isolation guarantees
# themselves rather than just "ok: true" — see
# server/scripts/archify-executor-image-probe.mjs's header for why
# markerObserved/networkAttemptFailed are required, not just ok.
executor_probe_output="$(docker exec "$container_name" node server/dist-runtime/archify-executor-image-probe.mjs)"
echo "executor probe output: $executor_probe_output"

executor_probe_ok="$(printf '%s' "$executor_probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(typeof r.ok==="boolean"?String(r.ok):"invalid");}catch{process.stdout.write("invalid");}});')"

case "$executor_probe_ok" in
  true)
    marker_observed="$(printf '%s' "$executor_probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(String(r.markerObserved===true));}catch{process.stdout.write("false");}});')"
    network_attempt_failed="$(printf '%s' "$executor_probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(String(r.networkAttemptFailed===true));}catch{process.stdout.write("false");}});')"
    if [ "$archify_smoke_mode" = "refusal" ]; then
      echo "FAIL: ARCHIFY_SMOKE_MODE=refusal forced bwrap_unavailable, but the executor probe reported ok:true — the executor ran the fixture unconfined instead of refusing (isolation guarantee silently bypassed)" >&2
      exit 1
    fi
    if [ "$marker_observed" != "true" ] || [ "$network_attempt_failed" != "true" ]; then
      echo "FAIL: executor probe reported ok:true but did not prove real isolation (markerObserved=$marker_observed, networkAttemptFailed=$network_attempt_failed) — bwrap likely exited without ever running the fixture" >&2
      exit 1
    fi
    echo "== executor probe ran isolated: fixture executed, network attempt failed from inside the sandbox =="
    ;;
  false)
    executor_probe_reason="$(printf '%s' "$executor_probe_output" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(d);process.stdout.write(String(r.reason||""));}catch{process.stdout.write("");}});')"
    echo "== executor probe refused fail-closed: reason=$executor_probe_reason =="
    if [ -z "$executor_probe_reason" ]; then
      echo "FAIL: executor probe reported ok:false with no refusal reason — this is not a recognized fail-closed shape" >&2
      exit 1
    fi
    if [ "$archify_smoke_mode" = "success" ] && [ "$executor_probe_reason" = "cgroup_delegation_unavailable" ]; then
      # Confirmed structural limitation of GitHub-hosted ubuntu-latest
      # runners (MON-1597 diagnostics, commits e78b23d/9f5102c/e64400e):
      # cgroupfs is mounted read-only for nested containers on these
      # runners' own cgroup (system.slice/hosted-compute-agent.service),
      # so cgroup.subtree_control can never be written there regardless of
      # ownership or process placement — both already fixed and verified
      # correct in docker-entrypoint.sh / archify-executor.ts, with no
      # effect on this refusal. This is NOT the silent "either branch is
      # fine" gap MON-1597 was filed to close: that gap accepted ANY
      # refusal reason with no explanation. This check now accepts only
      # this one precise, documented reason on this one known-unsupported
      # runner, and still hard-fails on every other reason (e.g.
      # bwrap_unavailable here would mean bubblewrap itself regressed).
      # See doc/archify-target-image-smoke.md "What this does NOT prove"
      # and doc/archify-executor.md for the full diagnostic trail. Product
      # decision (MON-1623, Takumi): the current Archify HTML-graph use
      # case does not execute the target app, so a self-hosted runner with
      # real cgroup v2 delegation is not authorized as of this change; if
      # one is provisioned later, this job will then require ok:true again
      # like any other reason, since cgroup_delegation_unavailable would no
      # longer be expected there.
      echo "== known platform limitation: GitHub-hosted runner cannot delegate cgroup v2 controllers to a nested container (cgroup_delegation_unavailable) — accepted here, see doc/archify-executor.md ==" >&2
    elif [ "$archify_smoke_mode" = "success" ]; then
      echo "post-refusal cgroup state (diagnostic, read-only):" >&2
      docker exec "$container_name" sh -c '
        echo "cgroup.procs (root, after the probe ran its own relocation attempt): $(cat /sys/fs/cgroup/cgroup.procs 2>&1 | tr "\n" " ")";
        echo "cgroup.subtree_control (root): $(cat /sys/fs/cgroup/cgroup.subtree_control 2>&1)";
        echo "archify-executor-self parking dir contents: $(ls -la /sys/fs/cgroup/archify-executor-self 2>&1)";
        echo "archify-executor-self cgroup.procs: $(cat /sys/fs/cgroup/archify-executor-self/cgroup.procs 2>&1 | tr "\n" " ")";
      ' >&2 || true
      echo "FAIL: ARCHIFY_SMOKE_MODE=success expects either the isolated-run branch or the one documented cgroup_delegation_unavailable limitation on this image/runner, but the executor probe refused fail-closed with an unrecognized reason=$executor_probe_reason instead — this is the gap MON-1597 closes: an unexplained or different refusal here must fail CI, not pass it silently" >&2
      exit 1
    fi
    if [ "$archify_smoke_mode" = "refusal" ] && [ "$executor_probe_reason" != "bwrap_unavailable" ]; then
      echo "FAIL: ARCHIFY_SMOKE_MODE=refusal expected reason=bwrap_unavailable (the forced condition), got reason=$executor_probe_reason — the refusal is not the one this run deliberately forced, so it does not prove what this job claims" >&2
      exit 1
    fi
    ;;
  *)
    echo "FAIL: executor probe output is neither {ok:true,...} nor {ok:false,reason,...} — got: $executor_probe_output" >&2
    exit 1
    ;;
esac

echo "== archify executor image probe ok =="
exit 0
