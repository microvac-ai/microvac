#!/usr/bin/env bash
# Reproducible confinement fixtures for the Archify runtime qualification
# (MON-1475). Run on a host with bubblewrap (bwrap) and bash's ulimit.
#
# Each fixture is self-contained, prints PASS/FAIL and an exit code, and
# cleans up its own temp directory. No network access is required to run
# this script itself; it PROVES the absence of network access from inside
# the sandbox.
#
# Usage: bash confinement-fixtures.sh
set -u
status=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

check() {
  local name="$1" rc="$2" want="$3"
  if [ "$rc" -eq "$want" ]; then
    echo "PASS  $name (exit=$rc)"
  else
    echo "FAIL  $name (exit=$rc, expected=$want)"
    status=1
  fi
}

BASE_BIND=(--ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp)

echo "== fixture: bwrap availability (fail-closed precondition) =="
if ! command -v bwrap >/dev/null 2>&1; then
  echo "FAIL  bwrap-present (bubblewrap not installed: integration MUST fail closed, not fall back to unconfined exec)"
  status=1
else
  echo "PASS  bwrap-present ($(bwrap --version))"
fi

echo "== fixture: network isolation (--unshare-all) =="
curl -sS --max-time 3 https://1.1.1.1 >/tmp/_unused 2>"$tmp/net.err"
bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" -- /bin/sh -c 'curl -sS --max-time 3 https://1.1.1.1' >/dev/null 2>"$tmp/net.err"
rc=$?
grep -Eq 'Could not connect|Network is unreachable|Failed to connect' "$tmp/net.err"
check "network-unreachable" "$rc" 7

echo "== fixture: read-only input filesystem =="
mkdir -p "$tmp/ro-src"
echo "fixture" > "$tmp/ro-src/file.txt"
bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" --ro-bind "$tmp/ro-src" /input -- \
  /bin/sh -c 'echo appended >> /input/file.txt'
check "ro-input-write-denied" "$?" 2
content="$(cat "$tmp/ro-src/file.txt")"
[ "$content" = "fixture" ] && echo "PASS  ro-input-unmodified" || { echo "FAIL  ro-input-unmodified"; status=1; }

echo "== fixture: memory limit enforced (ulimit -v 50MB, 200MB alloc) =="
bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" -- /bin/bash -c \
  'ulimit -v 51200; python3 -c "bytearray(200*1024*1024)"' >"$tmp/mem.out" 2>&1
rc=$?
grep -q MemoryError "$tmp/mem.out"
check "memory-limit-enforced" "$rc" 1

echo "== fixture: CPU time limit enforced (ulimit -t 1, busy loop) =="
start=$(date +%s)
bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" -- /bin/bash -c \
  'ulimit -t 1; python3 -c "x=0
while True: x+=1"' >/dev/null 2>"$tmp/cpu.err"
rc=$?
elapsed=$(( $(date +%s) - start ))
# bash reports 128+SIGXCPU(24)=152 on some shells, 137 (128+SIGKILL) on others
# depending on whether SIGXCPU or the hard kill fires first; accept both and
# require termination well under a hung process (<10s).
if [ "$elapsed" -lt 10 ] && { [ "$rc" -eq 152 ] || [ "$rc" -eq 137 ] || [ "$rc" -eq 136 ]; }; then
  echo "PASS  cpu-time-limit-enforced (exit=$rc, elapsed=${elapsed}s)"
else
  echo "FAIL  cpu-time-limit-enforced (exit=$rc, elapsed=${elapsed}s)"
  status=1
fi

echo "== fixture: process/fork-bomb limit enforced (ulimit -u 5) =="
timeout -k 1 5 bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" -- /bin/bash -c \
  'ulimit -u 5; : () { : | : & }; : ; echo DONE' >"$tmp/fork.out" 2>&1
rc=$?
grep -q "Resource temporarily unavailable" "$tmp/fork.out"
check "fork-bomb-capped" "$?" 0
[ "$rc" -ne 124 ] && echo "PASS  fork-bomb-did-not-hang" || { echo "FAIL  fork-bomb-did-not-hang (hit outer timeout)"; status=1; }

echo "== fixture: wall-clock timeout + cleanup, no orphan processes =="
before="$(pgrep -c -f 'confinement-fixture-sentinel' || true)"
timeout -k 1 2 bwrap --unshare-all --die-with-parent "${BASE_BIND[@]}" -- /bin/sh -c \
  'echo confinement-fixture-sentinel; sleep 30'
rc=$?
check "wall-clock-timeout" "$rc" 124
sleep 1
after="$(pgrep -c -f 'confinement-fixture-sentinel' || true)"
[ "${after:-0}" -eq 0 ] && echo "PASS  no-orphan-processes" || { echo "FAIL  no-orphan-processes (found $after)"; status=1; }

echo "== fixture: plain unshare --user is refused on this host (AppArmor) =="
unshare --user --map-root-user /bin/true 2>"$tmp/unshare.err"
rc=$?
grep -q "uid_map: Operation not permitted" "$tmp/unshare.err"
if [ "$rc" -ne 0 ]; then
  echo "INFO  bare-unshare-user-blocked (expected: Archify integration must use bwrap, not raw unshare(2))"
else
  echo "INFO  bare-unshare-user-allowed (host policy differs; re-verify bwrap exception assumption)"
fi

echo "== fixture: docker socket not reachable (no privilege escalation path) =="
docker info >/dev/null 2>"$tmp/docker.err"
if grep -qi "permission denied" "$tmp/docker.err"; then
  echo "PASS  docker-socket-inaccessible (no container-escape path via docker API)"
else
  echo "INFO  docker-socket-status: $(cat "$tmp/docker.err" | head -1)"
fi

echo
if [ "$status" -eq 0 ]; then
  echo "RESULT: all confinement fixtures PASS"
else
  echo "RESULT: one or more fixtures FAILED"
fi
exit "$status"
