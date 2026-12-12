#!/usr/bin/env bash
# Builds the Microvac target image (same Dockerfile shipped to production)
# and starts it under its ordinary security profile: default (non-root) UID,
# no --privileged, no capability additions, no docker.sock mount, no host
# network. Then waits for /api/health to report "ok".
#
# This proves the target image builds and boots reproducibly, AND (MON-1483)
# that calling into the real `runArchifyPrepare()` wiring from inside this
# exact image never falls back to an unconfined `archify prepare`: it either
# runs isolated or refuses with an explicit fail-closed reason. It does NOT
# by itself prove isolation is *available* on this image today — the
# Dockerfile does not install bwrap yet (doc/archify-executor.md), so the
# expected, asserted-on-purpose outcome right now is the refusal branch
# (`reason: "bwrap_unavailable"`), not the isolated-run branch. A future
# change that adds bwrap to the image moves this smoke test's observed
# outcome to the isolated-run branch with no change to this script: both
# branches are accepted below, and the only hard failure is a crash, a hang,
# or a result shaped like neither branch.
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
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$repo_root"

image_tag="${1:-microvac-archify-target-image-smoke:local}"
timeout_seconds="${SMOKE_TIMEOUT_SECONDS:-300}"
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
docker run -d \
  --name "$container_name" \
  -p "127.0.0.1:${port}:3100" \
  -v "$fixture_root:/archify-fixture-root:ro" \
  -e HOST=0.0.0.0 \
  -e PORT=3100 \
  -e SERVE_UI=false \
  -e NODE_ENV=production \
  -e BETTER_AUTH_SECRET="$auth_secret" \
  -e PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY=dedicated_container_per_company \
  -e PAPERCLIP_ARCHIFY_TRUSTED_ROOTS="{\"${fixture_company_id}\":\"/archify-fixture-root\"}" \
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
exit 0
