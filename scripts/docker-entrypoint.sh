#!/bin/sh
set -e

# Timestamped progress lines make the pre-start phase (container start to
# the first app log line) measurable from the container log alone.
log() {
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) docker-entrypoint.sh: $*"
}

log "starting"

# Capture runtime UID/GID from environment variables, defaulting to 1000
PUID=${USER_UID:-1000}
PGID=${USER_GID:-1000}

# Without root we can neither remap the node user (usermod/groupmod/chown)
# nor switch users (gosu needs CAP_SETUID/CAP_SETGID), so exec directly.
# This covers Kubernetes restricted PodSecurity (runAsNonRoot + runAsUser)
# as well as platforms that assign arbitrary UIDs (e.g. OpenShift); for the
# latter a UID/GID mismatch is unfixable here, so warn instead of letting
# usermod fail cryptically and keep volume-permission issues diagnosable.
if [ "$(id -u)" -ne 0 ]; then
    if [ "$(id -u)" -ne "$PUID" ] || [ "$(id -g)" -ne "$PGID" ]; then
        echo "docker-entrypoint.sh: running unprivileged as $(id -u):$(id -g); cannot remap to requested ${PUID}:${PGID}" >&2
    fi
    log "starting app as $(id -u):$(id -g)"
    exec "$@"
fi

# Adjust the node user's UID/GID if they differ from the runtime request.
#
# `usermod -u` and `usermod -g` also re-own every file under the user's home
# directory. When that home is the app home (the data volume), the walk can
# take minutes on a large home, and the app cannot start until it ends. In
# that case the remap runs while the home points at a placeholder path that
# does not exist, so usermod changes only the account, and the ownership probe
# below repairs the app home when the IDs really changed (the home directory
# itself then has the old owner, which the shallow probe detects on the same
# boot). A passwd home outside the app home is not covered by that probe, so
# it keeps the plain usermod behavior, which re-owns it.
#
# The placeholder embeds the original home, so a boot that stops between the
# two usermod -d calls is repaired on the next start of the same container.
remap_home_prefix="/nonexistent/paperclip-uid-remap"
node_home="$(getent passwd node 2>/dev/null | cut -d: -f6 || true)"
case "$node_home" in
    "$remap_home_prefix"/*)
        node_home="${node_home#"$remap_home_prefix"}"
        echo "Restoring node home to $node_home after an interrupted remap"
        usermod -d "$node_home" node
        ;;
esac

remap_uid=0
remap_gid=0
[ "$(id -u node)" -ne "$PUID" ] && remap_uid=1
[ "$(id -g node)" -ne "$PGID" ] && remap_gid=1
app_home="${PAPERCLIP_HOME:-/paperclip}"
move_home=0
if { [ "$remap_uid" -eq 1 ] || [ "$remap_gid" -eq 1 ]; } \
    && [ -n "$node_home" ] && [ "${node_home%/}" = "${app_home%/}" ]; then
    move_home=1
    usermod -d "$remap_home_prefix$node_home" node
fi

if [ "$remap_uid" -eq 1 ]; then
    echo "Updating node UID to $PUID"
    usermod -o -u "$PUID" node
fi

if [ "$remap_gid" -eq 1 ]; then
    echo "Updating node GID to $PGID"
    groupmod -o -g "$PGID" node
    usermod -g "$PGID" node
fi

if [ "$move_home" -eq 1 ]; then
    usermod -d "$node_home" node
fi

# Ensure the app home is owned by the runtime user BEFORE dropping
# privileges -- not only after a UID/GID remap. A freshly mounted volume
# (Docker named volume, Railway volume, Kubernetes PV) arrives root-owned
# and shadows the image's build-time chown, so with the default UID the old
# remap-only condition dropped privileges onto an unwritable home and the
# server crashed on its first mkdir.
#
# A full-tree probe costs one stat per file. On a home with many agent
# worktrees and node_modules trees that is minutes of boot time, so the
# probe is tiered:
#  1. A shallow probe (the home and its first few levels) runs on every
#     boot. It catches a fresh root-owned mount and a UID/GID remap, because
#     both change the owner of the home directory itself.
#  2. A full-tree probe runs only when the marker file below is missing or
#     records a different node UID/GID. It catches a mismatch deeper in the
#     tree (init containers, backup restores, files written before a remap,
#     the first boot after an upgrade from an older image).
# Any mismatch repairs the whole tree. After a clean probe or a repair, the
# marker records the verified node UID/GID, so later boots skip the full
# walk. Delete the marker to force a full probe on the next boot.
home_dir="${PAPERCLIP_HOME:-/paperclip}"
ownership_marker="$home_dir/.paperclip-ownership-verified"
ownership_shallow_depth=3

# Sets needs_repair=1 when any entry is not node:node, and probe_failed=1
# when find exits non-zero (for example, an I/O error), so an incomplete
# walk is never recorded as verified. The arguments bound the walk (empty
# for the full tree); -quit stops at the first mismatch.
probe_ownership() {
    if ! first_mismatch="$(find "$home_dir" "$@" \( ! -user node -o ! -group node \) -print -quit 2>/dev/null)"; then
        probe_failed=1
        log "ownership probe of $home_dir failed; it will run again on the next boot"
    fi
    if [ -n "$first_mismatch" ]; then
        needs_repair=1
    fi
}

if [ -d "$home_dir" ]; then
    expected_marker="v1 $(id -u node):$(id -g node)"
    current_marker="$(cat "$ownership_marker" 2>/dev/null || true)"
    needs_repair=0
    probe_failed=0
    probe_ownership -maxdepth "$ownership_shallow_depth"
    if [ "$needs_repair" -eq 0 ] && [ "$current_marker" != "$expected_marker" ]; then
        log "full ownership probe of $home_dir (no current marker)"
        probe_started=$(date +%s)
        probe_ownership
        log "full ownership probe finished in $(( $(date +%s) - probe_started ))s"
    fi

    if [ "$needs_repair" -eq 1 ]; then
        log "repairing ownership of $home_dir to node:node"
        repair_started=$(date +%s)
        chown -R node:node "$home_dir"
        log "ownership repair finished in $(( $(date +%s) - repair_started ))s"
    fi

    # Record the marker only when the tree is known good: a successful
    # recursive chown (set -e stops the script if it fails), or probes that
    # all completed without a mismatch.
    if [ "$current_marker" != "$expected_marker" ] && { [ "$needs_repair" -eq 1 ] || [ "$probe_failed" -eq 0 ]; }; then
        # Write as node so the marker itself never trips the shallow probe
        # (root-squashed network mounts included). Best effort: a read-only
        # home only costs a full probe on the next boot.
        # shellcheck disable=SC2016 # $1/$2 expand in the inner shell
        gosu node sh -c 'printf "%s\n" "$1" > "$2"' sh "$expected_marker" "$ownership_marker" 2>/dev/null || true
    fi
fi

# Archify isolated-executor cgroup delegation (MON-1597). A container
# started with Docker's default (private, v2) cgroup namespace sees its own
# delegated subtree as the root of that namespace -- /proc/self/cgroup reads
# exactly "0::/" -- so re-owning "/sys/fs/cgroup" from inside the container
# touches only this container's own cgroup, nothing on the host and no
# sibling container's. That subtree's files stay root:root while this
# entrypoint is root, and server/src/services/archify-executor.ts then needs
# write access to cgroup.subtree_control/cgroup.procs there (after dropping
# to the non-root $PUID:$PGID user below) to create child cgroups for each
# isolated run. This re-own is exactly the delegation a systemd unit with
# Delegate=yes performs for its own non-root main process: it adds no
# capability and does not touch --privileged/--cap-add.
#
# Any other value -- a path under the line, such as a shared system slice --
# means this process does not have its own private cgroup namespace (for
# example: a bare host, or a container started with --cgroupns=host). That
# cgroup is not exclusively ours: other processes or containers on the same
# host can live under the same path, so re-owning it would change
# permissions out from under them. Skip the chown there and let the Archify
# probe report its own fail-closed reason instead.
own_cgroup_line="$(awk -F: '$1 == "0" {print; exit}' /proc/self/cgroup 2>/dev/null || true)"
case "$own_cgroup_line" in
    0::/)
        own_cgroup_dir="/sys/fs/cgroup"
        if chown -R "$PUID:$PGID" "$own_cgroup_dir" 2>/dev/null; then
            log "delegated own cgroup ($own_cgroup_dir) to ${PUID}:${PGID}"
        else
            log "could not chown own cgroup ($own_cgroup_dir); isolated Archify runs may refuse with cgroup_delegation_unavailable"
        fi
        ;;
    0::*)
        log "own cgroup ($own_cgroup_line) is not this process's private namespace root, so it is shared with other processes outside this container; left untouched for safety. Isolated Archify runs may refuse with cgroup_delegation_unavailable"
        ;;
    *)
        log "cgroup v2 not detected for this container (no single 0:: line in /proc/self/cgroup); isolated Archify runs will refuse with cgroup_v2_unavailable or cgroup_delegation_unavailable"
        ;;
esac

log "starting app as node"
exec gosu node "$@"
