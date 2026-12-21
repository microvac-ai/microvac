#!/usr/bin/env python3
"""Run guard of the Microvac Hermes adapter (ADR 0033).

The adapter launches every ``hermes chat`` run through this guard (the
``hermes_local`` default when ``adapterConfig.hermesCommand`` is unset). It moved
here from company-os ``tools/paperclip-run-slot.py`` (company-os ADR 0029 §2):
Microvac carries run orchestration, company-os only defines the fleet.

It stays a separate process on purpose: a hot Microvac restart (KillMode=process)
adopts the run but loses its stdout/stderr pipes, and only a process outside the
server can then spool the output and record the exit code for the next server
(``server/src/services/heartbeat/adopted-run-output-recovery.ts``).

The global run cap is not enforced here any more: Microvac admits at most
``MICROVAC_MAX_CONCURRENT_RUNS`` runs (``instance-run-slots.ts``) and queues the
rest. The guard:

1. When ``HERMES_HOME`` is set, holds a per-profile lock for the whole run;
   waiting runs print a progress line every minute so the liveness watchdog
   sees output. Two Paperclip agent identities can share one Hermes profile by
   design (``general-lead-dev``, MonniTeam's and Tsuzuri's Takumi), and the
   vendor skill-symlink reconciliation is not safe for two concurrent writers
   on the same profile directory (MON-1030, MON-961: "Cannot reconcile Hermes
   skill … occupied by another installation", run fails before the agent
   starts). Microvac already refuses to start such runs together
   (``SharedProfileBusy``); this lock also covers adopted runs and manual
   launches.
2. Retries a launch only when Hermes states the prompt was never sent
   ("message was not sent", gateway draining/starting). A run whose outcome
   is unknown ("turn outcome is unknown") is never retried here.
   While ``hermes update`` runs (its checkout kernel lock is held), the launch
   is deferred until the update ends, before taking any lock, and again
   before every retry: a launch during an update fails in 150 ms ("Gateway
   draining: update_paused", half-updated imports) and Paperclip's transient
   retries burned one run every ~15 s (MON-1528, 23 failed runs on 10/12).
   A failure with no Hermes session started while an update runs, or naming
   the update, is retried like a drain.
3. Passes every non-``chat`` invocation (``--version``, environment tests)
   straight through without taking a slot.
4. Model and reasoning effort are not decided here any more: Microvac sets
   them per run (agent ``adapterConfig`` or task run settings, chosen by the
   task-routing plugin, ADR Microvac 0016) and the Hermes adapter passes
   ``-m``/``--reasoning`` itself.
5. Adapter-side corrections, carried here instead of patching
   ``@paperclipai/hermes-paperclip-adapter`` (ADR 0012, PLUGIN-SPEC §D10):
   - working directory: the child starts in the run's provisioned execution
     workspace (``PAPERCLIP_WORKSPACE_CWD`` when present, else
     ``contextSnapshot.paperclipWorkspace.cwd`` of ``PAPERCLIP_RUN_ID``, which
     Paperclip persists before calling the adapter). The upstream adapter
     prefers the static ``adapterConfig.cwd``. Fail-open with a log line;
   - model/provider: the adapter's ``-m auto`` default is dropped, and a
     ``--provider`` only pinned next to it (an explicit
     ``adapterConfig.provider``) is dropped too, so the Hermes profile default
     stays in charge;
   - recovery wake ``deliberate_wait_without_target``: the generic "recover,
     do not do the work" contract is rewritten into an owner disposition
     repair in the ``-q`` prompt;
   - stdout: inline ``│`` diff-box lines are prefixed ``[tool] `` (kept in the
     run log, dropped from the posted comment); a ``session_id:`` line that
     Hermes printed on stderr only is repeated on stdout at the end, where the
     adapter looks for it first;
   - environment: ``PAPERCLIP_AGENT_JWT_SECRET`` (the server's run-token
     signing key, inherited through ``process.env``) never reaches the child;
   - completion: an atomic ``orphaned-output/<runId>.exit.json`` sentinel records
     the child exit code and UTC completion time, even when output was not spooled;
   - secondary preemption: the wrapper reads its run's persisted yield request and
     relays it in a private per-session companion file for microvac-guard;
   - quota readings (ADR Microvac 0041): when the turn runs in the gateway, the
     ``microvac-guard`` run hook cannot reach this run's stderr and appends its
     readings to ``paperclip-runs/<session>.quota.jsonl``; the wrapper relays
     each one as a ``MICROVAC_QUOTA <json>`` stderr line when the child exits.
6. No Hermes turn outlives its run on a workspace (MON-1617). Killing the
   ``hermes chat`` client (Microvac shutdown, cancellation, timeout) only closes
   its websocket: the gateway ran the turn to its end and kept writing in the
   worktree under the next run. The wrapper holds an exclusive lock on the
   execution workspace for the whole run, records the run's session under
   ``LOCK_DIR/workspace-turns/``, and on any unclean end interrupts that turn
   through the gateway (``hermes-turn-control.py``: ``session.interrupt``, then
   waits until it stops). A record left by a run killed outright (SIGKILL) is
   handled by the next run of the workspace before it sends anything: the turn
   is interrupted, or the start is refused (75) with the session and run named.

Environment overrides: PAPERCLIP_RUN_SLOT_MAX_WAIT_SEC,
PAPERCLIP_RUN_SLOT_LOCK_DIR, PAPERCLIP_REAL_HERMES, PAPERCLIP_API_URL,
PAPERCLIP_MODEL_ROUTING_CONFIG, PAPERCLIP_DISABLE_MODEL_ROUTING,
PAPERCLIP_HERMES_INSTALL_ROOT, PAPERCLIP_HERMES_UPDATE_MAX_WAIT_SEC,
PAPERCLIP_HERMES_TURN_CONTROL, PAPERCLIP_HERMES_TURN_STOP_WAIT_SEC. The per-profile
lock uses PAPERCLIP_RUN_SLOT_LOCK_DIR (same directory and file names as the
company-os wrapper, so both exclude each other while agents move over) and
PAPERCLIP_RUN_SLOT_MAX_WAIT_SEC; it only engages when HERMES_HOME is set.
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PAPERCLIP_API_URL = os.environ.get("PAPERCLIP_API_URL", "http://127.0.0.1:3100").rstrip("/")

REAL_HERMES = os.environ.get("PAPERCLIP_REAL_HERMES") or shutil.which("hermes") or "hermes"
MAX_WAIT_SEC = int(os.environ.get("PAPERCLIP_RUN_SLOT_MAX_WAIT_SEC", str(30 * 60)))
LOCK_DIR = Path(os.environ.get("PAPERCLIP_RUN_SLOT_LOCK_DIR", str(Path.home() / ".paperclip" / "run-slots")))
PROGRESS_EVERY_SEC = 60
POLL_SEC = 2.0
RETRY_DELAYS_SEC = (15, 30, 45, 60, 90, 120)

NOT_SENT_MARKERS = (
    "n'a pas été envoyé",
    "was not sent",
)
GATEWAY_TRANSIENT_MARKERS = (
    "Gateway draining",
    "Gateway starting",
    "Gateway stopping",
    "Gateway could not start",
    "gateway_not_ready",
    "Gateway bootstrap timed out",
    "Gateway bootstrap identity changed",
)
UNKNOWN_OUTCOME_MARKERS = ("turn outcome is unknown",)
HERMES_INSTALL_ROOT = Path(os.environ.get("PAPERCLIP_HERMES_INSTALL_ROOT", str(Path.home() / ".hermes" / "hermes-agent")))
UPDATE_MAX_WAIT_SEC = int(os.environ.get("PAPERCLIP_HERMES_UPDATE_MAX_WAIT_SEC", str(45 * 60)))
UPDATE_MARKERS = ("update_paused", "an update is still running")
SESSION_STARTED = re.compile(r'^session_id:[ \t]*\S|"session_id":\s*"[^"\s]', re.M)
TAIL_BYTES = 16384
SESSION_LINE = re.compile(rb"^session_id:\s*(\S+)", re.M)
CHILD_ENV_DROP = ("PAPERCLIP_AGENT_JWT_SECRET",)
RECOVERY_CAUSE_OWNER_REPAIR = "- recovery cause: deliberate_wait_without_target"
RECOVERY_CONTRACT_START = "Recovery contract: your job is to RECOVER this task"
RECOVERY_CONTRACT_END = "Fallback preference order:"
RECOVERY_OWNER_REPAIR = (
    "Disposition repair: you are the owner of this task. Your previous run ended on a prose wait "
    "without any valid Paperclip disposition. Continue the assigned work now when it is actionable, "
    "applying the latest user direction and preserving every approval gate. Before ending, record "
    "exactly one valid disposition through the Paperclip API (skill `paperclip`, curl with "
    "$PAPERCLIP_API_URL and $PAPERCLIP_API_KEY): `done` with its deliverable, `in_review` with a real "
    "pending native interaction (POST /api/issues/{id}/interactions) or reviewer, `blocked` with blockedByIssueIds or an "
    "unblockDescriptor naming a concrete owner and action, or `in_progress` only with a live "
    "continuation. Do not call the recovery-action resolve endpoint, do not hand the task back to "
    "yourself, and never conclude that no Paperclip tool is available."
)

_terminating = False
_child: subprocess.Popen | None = None


_out_lock = threading.Lock()


def _spool_dir() -> Path:
    return Path(os.environ.get("PAPERCLIP_RUN_SPOOL_DIR", str(LOCK_DIR / "orphaned-output")))


def _detach_to_spool(stream) -> None:
    """Point ``stream``'s fd at a spool file once its reader is gone.

    A Microvac restart (core update, KillMode=process) adopts the run process but
    not its stdout/stderr pipes: the next write raised BrokenPipeError and the
    wrapper died, taking the agent with it. Re-pointing the fd itself (dup2) also
    covers every later write and the interpreter's final flush."""
    name = "stderr" if stream is sys.stderr else "stdout"
    directory = _spool_dir()
    directory.mkdir(parents=True, exist_ok=True)
    run_id = os.environ.get("PAPERCLIP_RUN_ID") or f"pid{os.getpid()}"
    path = directory / f"{run_id}.{name}.log"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        os.dup2(fd, stream.fileno())
    finally:
        os.close(fd)


def _write_out(stream, data: bytes) -> None:
    """Write raw bytes to stdout/stderr, surviving the death of the reader."""
    with _out_lock:
        try:
            stream.buffer.write(data)
            stream.buffer.flush()
        except BrokenPipeError:
            _detach_to_spool(stream)
            stream.buffer.write(data)
            stream.buffer.flush()


def say(message: str) -> None:
    # `[hermes]` prefix: the Hermes adapter keeps these lines in the run log but
    # drops them from the response it posts as the issue comment.
    _write_out(sys.stdout, f"[hermes] [run-guard] {message}\n".encode("utf-8"))


def _on_signal(signum, _frame):
    global _terminating
    _terminating = True
    if _child is not None and _child.poll() is None:
        try:
            _child.send_signal(signum)
        except ProcessLookupError:
            pass


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def profile_lock_path(home: str) -> Path:
    digest = hashlib.sha256(os.path.realpath(home).encode("utf-8")).hexdigest()[:20]
    return LOCK_DIR / f"profile-{digest}"


class ProfileLease:
    """Registration of this run in its profile's holder list (see ``acquire_profile_lock``)."""

    def __init__(self, home: str, member: str) -> None:
        self.home = home
        self.member = member

    def release(self) -> None:
        guard = open(profile_lock_path(self.home), "a+")
        try:
            fcntl.flock(guard.fileno(), fcntl.LOCK_EX)
            holders = [h for h in _read_holders(self.home) if h.get("pid") != os.getpid()]
            _write_holders(self.home, holders)
        except OSError:
            pass
        finally:
            guard.close()


def _holders_path(home: str) -> Path:
    return profile_lock_path(home).with_name(profile_lock_path(home).name + ".holders")


def _read_holders(home: str) -> list[dict]:
    try:
        data = json.loads(_holders_path(home).read_text() or "[]")
    except (OSError, ValueError):
        return []
    return [h for h in data if isinstance(h, dict) and isinstance(h.get("pid"), int)]


def _write_holders(home: str, holders: list[dict]) -> None:
    path = _holders_path(home)
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(holders))
    os.replace(tmp, path)


def _profile_member() -> str:
    # Runs of one Paperclip agent identity may share the profile; an unknown identity
    # never matches another run, so it stays serialized as before.
    return os.environ.get("PAPERCLIP_AGENT_ID") or f"pid-{os.getpid()}"


def acquire_profile_lock(home: str | None):
    """Per-profile admission, held for the whole run.
    None (no wait) when ``home`` is falsy — fail-open, never blocks a run whose
    adapterConfig does not carry HERMES_HOME.

    Two Paperclip agent identities can share one Hermes profile by design (e.g.
    ``general-lead-dev``, shared between MonniTeam's and Tsuzuri's Takumi — see
    docs/design/paperclip-recadrage/CONTEXT.md §9). The vendor skill-symlink step
    (``reconcileHermesPaperclipSkills`` in ``@paperclipai/hermes-paperclip-adapter``,
    run at every dispatch) re-points the same runtime skill name at each company's
    versioned copy, and a run of the other identity sees it as "occupied by another
    installation" and Hermes exits before the agent starts (MON-961, MON-1030).

    Runs of the SAME identity point every skill at the same copy, so they may run
    side by side: that is what lets an agent's ``maxConcurrentRuns`` above 1 take
    effect (before, a second run of Takumi waited here for the whole first run).
    Runs of another identity still wait until the profile has no holder left.

    The profile lock file is now a short guard around the holder list
    (``profile-<digest>.holders``, dead pids swept). A wrapper of the previous
    version holds the same file exclusively for its whole run, so both versions
    exclude each other during a deploy.
    """
    if not home:
        return None
    LOCK_DIR.mkdir(parents=True, exist_ok=True)
    member = _profile_member()
    started = time.monotonic()
    next_progress = started + PROGRESS_EVERY_SEC
    announced = False
    while not _terminating:
        guard = open(profile_lock_path(home), "a+")
        others: list[dict] = []
        try:
            fcntl.flock(guard.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            others = [{"member": "?", "run": "run en cours (verrou exclusif)"}]
        else:
            holders = [h for h in _read_holders(home) if _pid_alive(h["pid"])]
            others = [h for h in holders if h.get("member") != member]
            if not others:
                holders.append({
                    "pid": os.getpid(), "member": member,
                    "run": os.environ.get("PAPERCLIP_RUN_ID", "?"),
                    "task": os.environ.get("PAPERCLIP_TASK_ID", "-"),
                    "since": time.strftime("%H:%M:%S"),
                })
                _write_holders(home, holders)
        finally:
            guard.close()
        if not others:
            if announced:
                waited = int(time.monotonic() - started)
                say(f"Profil Hermes libéré après {waited // 60} min {waited % 60} s d'attente.")
            return ProfileLease(home, member)
        now = time.monotonic()
        if not announced:
            say(
                f"Profil Hermes partagé occupé par une autre identité d'agent ({home}) ; "
                "mise en file d'attente pour éviter la course sur les liens de skills (MON-1030)."
            )
            announced = True
        if now - started >= MAX_WAIT_SEC:
            return None
        if now >= next_progress:
            minutes = int((now - started) // 60)
            holder = "; ".join(f"{h.get('member')} run={h.get('run')}" for h in others) or "inconnu"
            say(f"Toujours en file pour le profil partagé ({minutes} min). Occupé par : {holder}")
            next_progress = now + PROGRESS_EVERY_SEC
        time.sleep(POLL_SEC)
    return None


def update_lock_path(root: Path | None = None) -> Path:
    """Checkout lock that ``hermes update`` holds for its whole process tree
    (``hermes_cli/update_lock.py::checkout_lock_path``)."""
    root = HERMES_INSTALL_ROOT if root is None else root
    return root / ".git" / "hermes-update.lock" if (root / ".git").is_dir() else root / ".hermes-update.lock"


def hermes_update_in_progress(root: Path | None = None) -> bool:
    """Hermes' own probe (``checkout_lock_held``): a shared, non-blocking try on the
    checkout lock, released at once. Holders lock exclusively; an updater meeting
    the probe waits instead of failing."""
    try:
        fd = os.open(update_lock_path(root), os.O_RDONLY)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except OSError:
        return False
    finally:
        os.close(fd)
    return False


def wait_for_hermes_update() -> bool:
    """Defer the launch while ``hermes update`` runs. False when the wait budget is
    spent or the run is terminating."""
    if not hermes_update_in_progress():
        return True
    say("Mise à jour Hermes en cours ; lancement différé jusqu'à sa fin (prompt non envoyé).")
    started = time.monotonic()
    next_progress = started + PROGRESS_EVERY_SEC
    while not _terminating:
        now = time.monotonic()
        if not hermes_update_in_progress():
            waited = int(now - started)
            say(f"Mise à jour Hermes terminée après {waited // 60} min {waited % 60} s d'attente.")
            return True
        if now - started >= UPDATE_MAX_WAIT_SEC:
            return False
        if now >= next_progress:
            say(f"Mise à jour Hermes toujours en cours ({int((now - started) // 60)} min).")
            next_progress = now + PROGRESS_EVERY_SEC
        time.sleep(POLL_SEC)
    return False


def tag_diff_line(line: bytes) -> bytes:
    """Inline write_file/patch diff boxes are tool display, never the agent's reply."""
    return b"[tool] " + line if line.lstrip().startswith("│".encode()) else line


class _DiffBoxTagger:
    """Line-oriented stdout filter; a partial line waits for its newline (64 KiB cap)."""

    def __init__(self):
        self.pending = b""

    def feed(self, chunk: bytes) -> bytes:
        data = self.pending + chunk
        cut = data.rfind(b"\n") + 1
        if cut == 0 and len(data) < 65536:
            self.pending = data
            return b""
        self.pending = data[cut:] if cut else b""
        body = data[:cut] if cut else data
        return b"".join(tag_diff_line(line) for line in body.splitlines(keepends=True))

    def flush(self) -> bytes:
        data, self.pending = self.pending, b""
        return tag_diff_line(data) if data else b""


def _pump(src, dst, tail: bytearray, tagger: _DiffBoxTagger | None = None, on_session=None) -> None:
    seen: set[bytes] = set()
    for chunk in iter(lambda: src.read1(4096) if hasattr(src, "read1") else src.read(4096), b""):
        if on_session is not None:
            # Search the tail too: the announce line can straddle two chunks.
            for match in SESSION_ANNOUNCE.finditer(bytes(tail[-256:]) + chunk):
                sid = match.group(1)
                if sid not in seen:
                    seen.add(sid)
                    try:
                        on_session(sid.decode("ascii"))
                    except OSError as exc:
                        say(f"Contexte Paperclip non écrit pour la session : {exc}")
        out = tagger.feed(chunk) if tagger else chunk
        if out:
            _write_out(dst, out)
        tail.extend(chunk)
        if len(tail) > TAIL_BYTES:
            del tail[: len(tail) - TAIL_BYTES]
    if tagger:
        rest = tagger.flush()
        if rest:
            _write_out(dst, rest)
    src.close()


def session_line_for_stdout(out_tail: bytes, err_tail: bytes) -> bytes:
    """`session_id: …` to repeat on stdout when Hermes printed it on stderr only."""
    if SESSION_LINE.search(out_tail):
        return b""
    found = SESSION_LINE.findall(err_tail)
    return b"\nsession_id: " + found[-1] + b"\n" if found else b""


def child_env(workspace: str | None) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in CHILD_ENV_DROP}
    if workspace:
        env["PAPERCLIP_WORKSPACE_CWD"] = workspace
        env["PWD"] = workspace
    return env


# Required for every chat run tied to a Paperclip task: if the adapter/orchestrator failed to
# inject these before spawning this wrapper, hermes-agent's fail-closed Paperclip run context
# silently drops every PAPERCLIP_* var from
# every tool child for the whole run — no exception, no log line — and the agent ends the run
# unable to call the Paperclip API at all (observed live: MON-1123, 2026-12-02). Logging this
# loudly here turns a silent, hard-to-diagnose `adapter_failed` into a visible, attributable signal
# in the run log that ops-watch and a human can both see.
REQUIRED_CHAT_CONTEXT = ("PAPERCLIP_API_URL", "PAPERCLIP_API_KEY", "PAPERCLIP_RUN_ID")


def warn_if_launch_context_missing(task_id: str | None) -> None:
    if not task_id:
        return
    missing = [name for name in REQUIRED_CHAT_CONTEXT if not os.environ.get(name)]
    if missing:
        say(
            "ALERTE contexte Paperclip absent au lancement : "
            f"{', '.join(missing)} non défini(s) alors que PAPERCLIP_TASK_ID={task_id}. "
            "Cause probable adapter_failed (cf. docs/operations/paperclip-hermes-adapter-override.md, "
            "fail-closed sans erreur explicite) : le run va démarrer sans pouvoir appeler l'API Paperclip."
        )


# Hermes upstream scrubs secret-looking names (*_KEY, *URL*) from terminal children, so the run's
# PAPERCLIP_* never reach `pc`/curl: they then call the loopback API unauthenticated, Paperclip
# reads that as `local-board`, and every such "human" comment wakes the assignee again (MON-1160:
# echo loops, `pc me` 401). Without patching Hermes, each profile lists RUN_CONTEXT_FILE in
# `terminal.shell_init_files`. Several runs of one agent can now share a profile, so that file is
# a fixed dispatcher: it sources `paperclip-runs/<session>.env`, written by this wrapper once
# Hermes prints the run's session id, and walks `sessions.parent_session_id` for subagents
# (their HERMES_SESSION_ID is their own). The per-session file is deleted when the run ends.
RUN_CONTEXT_FILE = "paperclip-run.env"
RUN_CONTEXT_DIR = "paperclip-runs"
QUOTA_SUFFIX = ".quota.jsonl"
QUOTA_LINE_PREFIX = b"MICROVAC_QUOTA "
QUOTA_PHASES = ("start", "end")
RESOLVE_COMMAND = "__resolve-run-context"
SESSION_ANNOUNCE = re.compile(rb"^Session:[ \t]*([A-Za-z0-9_.:-]+)[ \t]*$", re.M)
SESSION_ID_SAFE = re.compile(r"[A-Za-z0-9_.:-]{1,200}\Z")
PENDING_WAIT_SEC = 20.0
PARENT_HOPS = 8
RUN_CONTEXT_VARS = ("PAPERCLIP_API_URL", "PAPERCLIP_API_KEY", "PAPERCLIP_RUN_ID",
                    "PAPERCLIP_AGENT_ID", "PAPERCLIP_COMPANY_ID", "PAPERCLIP_TASK_ID",
                    # GitHub broker credentials (MON-1211): the native runtime mints these into
                    # the run's own process env for managed git push/pull, but they are scrubbed
                    # the same way PAPERCLIP_API_KEY is (see comment above) before reaching
                    # terminal/execute_code children. Without them here, the git wrapper
                    # (adapter-utils/github-launcher) never sees a broker token and every managed
                    # push fails capability_missing regardless of connection health.
                    "PAPERCLIP_GITHUB_BROKER_TOKEN", "PAPERCLIP_GITHUB_BROKER_URL",
                    "PAPERCLIP_GITHUB_BRIDGE_TOKEN", "PAPERCLIP_GITHUB_AUTH_MODE",
                    "PAPERCLIP_GITHUB_HOST_HOME", "PAPERCLIP_GITHUB_LAUNCHER_DIR",
                    "PAPERCLIP_GIT_METADATA_ROOTS", "GH_CONFIG_DIR",
                    # Runtime connection tools (MON-1382): hermes_local receives them by
                    # environment delivery, and `microvac connections search|request` reads them
                    # there; scrubbed like the rest, no agent could discover a connection.
                    # Run-scoped token (connection_intents, 1 h), weaker than PAPERCLIP_API_KEY.
                    "PAPERCLIP_RUNTIME_TOOLS_TOKEN", "PAPERCLIP_RUNTIME_TOOLS_EXPIRES_AT",
                    "PAPERCLIP_RUNTIME_TOOLS_CONNECTIONS_SEARCH_URL",
                    "PAPERCLIP_RUNTIME_TOOLS_CONNECTION_REQUEST_URL")


# Agent-bound variables (MON-1272, MON-1314): Microvac resolves an agent's `adapterConfig.env`
# and its secret scopes (Secrets page) into this wrapper's environment, but the multiplexed
# Hermes gateway runs the session and never forwards a client's secret-looking variables to its
# tools (`agent/session_client_env.py`), so `env | grep OVH_` stays empty in the agent's terminal.
# They are the variables the server added on top of its own environment (the adapter spawns this
# wrapper directly with `{...process.env, ...config.env, ...paperclipEnv}`), so they are found by
# diffing against the parent process. Hermes' control vars and other PAPERCLIP_* stay out.
_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
_BOUND_ENV_EXCLUDED_PREFIXES = ("PAPERCLIP_", "HERMES_", "GIT_", "GH_", "GITHUB_", "SSH_")
# Process plumbing the server or adapter adds or rewrites, never agent data: ensurePathInEnv,
# sandbox HOME, and the managed GitHub launcher's git/gh/ssh environment (BASH_ENV, ZDOTDIR,
# GIT_*, GH_*, GITHUB_*, SSH_*, per-run TMP), which the git wrapper rebuilds itself from
# PAPERCLIP_GITHUB_* (RUN_CONTEXT_VARS) and must not leak into every shell of the terminal.
_BOUND_ENV_EXCLUDED = frozenset({"PATH", "HOME", "PWD", "OLDPWD", "SHLVL", "_", "SHELL", "USER",
                                 "LOGNAME", "TMPDIR", "TMP", "TEMP", "LANG", "TERM", "NODE_OPTIONS",
                                 "BASH_ENV", "ENV", "ZDOTDIR", "VIPSHOME"})
_READ_PARENT = object()
_SERVER_MARKER = "PAPERCLIP_AGENT_JWT_SECRET"


def _parent_environ() -> dict[str, str] | None:
    try:
        raw = Path(f"/proc/{os.getppid()}/environ").read_bytes()
    except OSError:
        return None
    pairs = (item.split(b"=", 1) for item in raw.split(b"\0") if b"=" in item)
    return {k.decode("utf-8", "replace"): v.decode("utf-8", "replace") for k, v in pairs}


def agent_bound_env(env, parent_env) -> dict[str, str]:
    """Variables the server bound to this agent, plus an UPPER_CASE alias for a lowercase name.

    Microvac's secret scope names the variable after the secret's lowercase key
    (`ovh_consumer_key`); the conventional name is added unless the agent already binds it.
    """
    if parent_env is None:
        return {}
    # Parent identity: only the Paperclip server holds the run-token signing key, and it hands
    # the same value to the wrapper. A re-parented wrapper (parent = init or a shell) fails here,
    # so inherited variables are never mistaken for agent bindings.
    marker = env.get(_SERVER_MARKER)
    if not marker or parent_env.get(_SERVER_MARKER) != marker:
        return {}
    bound = {
        name: value for name, value in env.items()
        if _IDENTIFIER.match(name) and name not in _BOUND_ENV_EXCLUDED
        and not name.startswith(_BOUND_ENV_EXCLUDED_PREFIXES)
        and parent_env.get(name) != value
    }
    for name, value in list(bound.items()):
        upper = name.upper()
        if upper != name and upper not in bound and upper not in env:
            bound[upper] = value
    return bound


def run_context_lines(env=None, parent_env=_READ_PARENT) -> list[str]:
    env = os.environ if env is None else env
    if parent_env is _READ_PARENT:
        parent_env = _parent_environ()
    lines = [f"export {name}={shlex.quote(env[name])}\n" for name in RUN_CONTEXT_VARS if env.get(name)]
    lines += [f"export {name}={shlex.quote(value)}\n"
              for name, value in sorted(agent_bound_env(env, parent_env).items())]
    return lines


def _write_private(path: Path, text: str) -> None:
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as handle:
            handle.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def dispatcher_script(home: str) -> str:
    wrapper = shlex.quote(str(Path(__file__).resolve()))
    return (
        "# Géré par le garde de run de l'adaptateur Hermes Microvac, ne pas éditer : contexte Paperclip du run de cette\n"
        "# session (paperclip-runs/<session>.env), retrouvé via HERMES_SESSION_ID et ses parents.\n"
        f"__pc_ctx=$(python3 {wrapper} {RESOLVE_COMMAND} {shlex.quote(home)} \"${{HERMES_SESSION_ID:-}}\" 2>/dev/null)\n"
        "[ -n \"$__pc_ctx\" ] && [ -r \"$__pc_ctx\" ] && . \"$__pc_ctx\"\n"
        "unset __pc_ctx\n"
    )


class RunContext:
    """Per-run context files under ``HERMES_HOME`` (see RUN_CONTEXT_FILE)."""

    def __init__(self, home: str, lines: list[str]) -> None:
        self.home = home
        self.lines = lines
        self.directory = Path(home) / RUN_CONTEXT_DIR
        self.pending = self.directory / f"{os.getpid()}.pending"
        self.written: list[Path] = []
        self.lock = threading.Lock()
        self.yield_request: dict | None = None

    def prepare(self) -> None:
        self.directory.mkdir(mode=0o700, exist_ok=True)
        os.chmod(self.directory, 0o700)  # nosemgrep: python.lang.security.audit.insecure-file-permissions.insecure-file-permissions -- owner-only, stricter than 0o644
        _write_private(Path(self.home) / RUN_CONTEXT_FILE, dispatcher_script(self.home))
        self.pending.touch(mode=0o600)

    def on_session(self, session_id: str) -> None:
        if not SESSION_ID_SAFE.match(session_id):
            return
        path = self.directory / f"{session_id}.env"
        with self.lock:
            _write_private(path, "".join(self.lines))
            self.written.append(path)
            if self.yield_request:
                _write_private(path.with_suffix(".yield.json"), json.dumps(self.yield_request))
            self.pending.unlink(missing_ok=True)

    def relay_yield(self, run: dict) -> None:
        requested, deadline = run.get("yieldRequestedAt"), run.get("yieldDeadlineAt")
        if run.get("slotClass") != "secondary" or not isinstance(requested, str) or not requested or not isinstance(deadline, str) or not deadline:
            return
        with self.lock:
            self.yield_request = {"yieldRequestedAt": requested, "yieldDeadlineAt": deadline}
            for path in self.written:
                _write_private(path.with_suffix(".yield.json"), json.dumps(self.yield_request))

    def relay_quota(self, write=None) -> int:
        """Relays the gateway hook's quota readings as ``MICROVAC_QUOTA`` stderr lines."""
        write = write or (lambda data: _write_out(sys.stderr, data))
        relayed = 0
        with self.lock:
            paths = list(self.written)
        for path in paths:
            readings = path.with_suffix(QUOTA_SUFFIX)
            try:
                lines = readings.read_text(encoding="utf-8").splitlines()
            except OSError:
                continue
            for line in lines:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(record, dict) or record.get("phase") not in QUOTA_PHASES \
                        or not isinstance(record.get("snapshot"), dict):
                    continue
                compact = json.dumps(record, ensure_ascii=False, separators=(",", ":"))
                write(QUOTA_LINE_PREFIX + compact.encode("utf-8") + b"\n")
                relayed += 1
            readings.unlink(missing_ok=True)
        return relayed

    def close(self) -> None:
        with self.lock:
            for path in self.written:
                path.with_suffix(QUOTA_SUFFIX).unlink(missing_ok=True)
                path.with_suffix(".yield.json").unlink(missing_ok=True)
                path.unlink(missing_ok=True)
            self.pending.unlink(missing_ok=True)
            self.written = []


def write_run_context(home: str | None, env=None, parent_env=_READ_PARENT) -> RunContext | None:
    if not home:
        return None
    context = RunContext(home, run_context_lines(env, parent_env))
    context.prepare()
    return context


def clear_run_context(context: RunContext | None) -> None:
    if context is None:
        return
    try:
        context.close()
    except OSError:
        pass


def _parent_session(home: str, session_id: str) -> str | None:
    import sqlite3

    db = Path(home) / "state.db"
    if not db.is_file():
        return None
    try:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2.0)
        try:
            row = conn.execute("SELECT parent_session_id FROM sessions WHERE id = ?", (session_id,)).fetchone()
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    return row[0] if row and row[0] else None


def _live_pending(directory: Path) -> bool:
    for marker in directory.glob("*.pending"):
        try:
            if _pid_alive(int(marker.stem)):
                return True
        except ValueError:
            pass
        marker.unlink(missing_ok=True)
    return False


def resolve_run_context(home: str, session_id: str, parents=_parent_session,
                        wait_sec: float | None = None) -> Path | None:
    """Context file of the run owning ``session_id`` (itself or an ancestor session).

    The first terminal call of a run can in theory beat the wrapper to the
    ``Session:`` line, so while a run of this profile has not published its file
    yet (live ``<pid>.pending``), the lookup retries for a few seconds."""
    directory = Path(home) / RUN_CONTEXT_DIR
    deadline = time.monotonic() + (PENDING_WAIT_SEC if wait_sec is None else wait_sec)
    while True:
        sid, hops = session_id, 0
        while sid and SESSION_ID_SAFE.match(sid) and hops <= PARENT_HOPS:
            candidate = directory / f"{sid}.env"
            if candidate.is_file():
                return candidate
            sid, hops = parents(home, sid), hops + 1
        if time.monotonic() >= deadline or not directory.is_dir() or not _live_pending(directory):
            return None
        time.sleep(0.5)


WORKSPACE_TURNS_DIR = "workspace-turns"
TURN_STOP_WAIT_SEC = int(os.environ.get("PAPERCLIP_HERMES_TURN_STOP_WAIT_SEC", "6"))
TURN_CONTROL_SCRIPT = Path(__file__).resolve().with_name("hermes-turn-control.py")


def _workspace_digest(workspace: str) -> str:
    return hashlib.sha256(os.path.realpath(workspace).encode("utf-8")).hexdigest()[:24]


def workspace_turn_record(workspace: str) -> Path:
    """Session of the last run launched on ``workspace`` whose turn is not known to be over."""
    return LOCK_DIR / WORKSPACE_TURNS_DIR / f"{_workspace_digest(workspace)}.json"


def acquire_workspace_lock(workspace: str | None):
    """Exclusive lock on the execution workspace for the whole run, or None when the wait is spent.

    Two runs of one identity may share a profile (``maxConcurrentRuns``), and a retry
    or recovery run of the same issue lands on the same worktree: neither may write
    there while the other's turn is alive (MON-1617)."""
    if not workspace:
        return None
    directory = LOCK_DIR / WORKSPACE_TURNS_DIR
    directory.mkdir(parents=True, exist_ok=True)
    handle = open(directory / f"{_workspace_digest(workspace)}.lock", "a+")
    started = time.monotonic()
    next_progress = started + PROGRESS_EVERY_SEC
    announced = False
    while not _terminating:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if announced:
                waited = int(time.monotonic() - started)
                say(f"Workspace libéré après {waited // 60} min {waited % 60} s d'attente.")
            return handle
        except BlockingIOError:
            pass
        now = time.monotonic()
        if not announced:
            say(f"Un autre run travaille dans ce workspace ({workspace}) ; attente de sa fin.")
            announced = True
        if now - started >= MAX_WAIT_SEC:
            break
        if now >= next_progress:
            say(f"Workspace toujours occupé ({int((now - started) // 60)} min).")
            next_progress = now + PROGRESS_EVERY_SEC
        time.sleep(POLL_SEC)
    handle.close()
    return None


def _close(handle) -> None:
    if handle is not None:
        handle.close()


def _turn_control_command() -> list[str] | None:
    override = os.environ.get("PAPERCLIP_HERMES_TURN_CONTROL", "").strip()
    if override:
        return shlex.split(override)
    try:
        done = subprocess.run([REAL_HERMES, "--print-runtime-command"], capture_output=True, text=True, timeout=20)
        python = json.loads(done.stdout)[0]
    except (OSError, ValueError, IndexError, KeyError, subprocess.SubprocessError):
        return None
    bootstrap = (
        "import os, runpy, sys; os.environ.pop('PYTHONHOME', None); os.environ.pop('PYTHONPATH', None); "
        f"sys.path.insert(0, {str(HERMES_INSTALL_ROOT)!r}); import hermes_bootstrap; "
        f"sys.argv[0] = {str(TURN_CONTROL_SCRIPT)!r}; runpy.run_path(sys.argv[0], run_name='__main__')"
    )
    return [python, "-I", "-c", bootstrap]


def stop_gateway_turn(session_id: str, home: str | None, wait_sec: int = TURN_STOP_WAIT_SEC) -> tuple[bool, str]:
    """Interrupt the gateway turn of ``session_id``; (True, detail) once no turn is alive.

    Killing the ``hermes chat`` client only closes its websocket: the gateway runs
    the turn to its end and its tools keep writing in the workspace."""
    command = _turn_control_command()
    if command is None:
        return False, "runtime Hermes introuvable pour interroger le gateway"
    env = {k: v for k, v in os.environ.items() if k not in CHILD_ENV_DROP}
    if home:
        env["HERMES_HOME"] = home
    else:
        env.pop("HERMES_HOME", None)
    try:
        done = subprocess.run([*command, "stop", session_id, str(wait_sec)], capture_output=True, text=True,
                              env=env, timeout=wait_sec + 30)
    except (OSError, subprocess.SubprocessError) as exc:
        return False, f"gateway non interrogé ({exc})"
    lines = done.stdout.strip().splitlines()
    try:
        state = json.loads(lines[-1]) if lines else {}
    except ValueError:
        state = {}
    if done.returncode == 0 and state.get("running") is False:
        return True, "interrompu" if state.get("interrupted") else "déjà terminé"
    if done.returncode == 3:
        return False, f"toujours actif après {wait_sec} s"
    return False, state.get("error") or (done.stderr.strip().splitlines() or [f"code {done.returncode}"])[-1]


class WorkspaceTurn:
    """Session of this run on its workspace, recorded until its turn is known to be over."""

    def __init__(self, workspace: str | None, home: str | None) -> None:
        self.record = workspace_turn_record(workspace) if workspace else None
        self.workspace = workspace
        self.home = home
        self.session_id: str | None = None

    def clear_orphan(self) -> str | None:
        """Stop a turn a dead run left on this workspace; the refusal reason if it lives on."""
        if self.record is None:
            return None
        try:
            previous = json.loads(self.record.read_text())
        except FileNotFoundError:
            return None
        except (OSError, ValueError):
            self.record.unlink(missing_ok=True)
            return None
        session_id = previous.get("sessionId")
        if not isinstance(session_id, str) or not SESSION_ID_SAFE.match(session_id):
            self.record.unlink(missing_ok=True)
            return None
        stopped, detail = stop_gateway_turn(session_id, previous.get("hermesHome") or None)
        if stopped:
            self.record.unlink(missing_ok=True)
            say(f"Tour Hermes {session_id} laissé par le run {previous.get('runId', '?')} sur ce workspace : {detail}.")
            return None
        return (f"tour Hermes {session_id} du run {previous.get('runId', '?')} toujours vivant sur ce workspace "
                f"({detail})")

    def on_session(self, session_id: str) -> None:
        if self.record is None or not SESSION_ID_SAFE.match(session_id):
            return
        self.session_id = session_id
        _write_private(self.record, json.dumps({
            "sessionId": session_id, "hermesHome": self.home or "", "runId": os.environ.get("PAPERCLIP_RUN_ID"),
            "pid": os.getpid(), "workspace": self.workspace,
        }))

    def finish(self, clean_exit: bool) -> None:
        if self.record is None or self.session_id is None:
            return
        if not clean_exit:
            stopped, detail = stop_gateway_turn(self.session_id, self.home)
            if not stopped:
                say(f"Tour Hermes {self.session_id} non confirmé arrêté ({detail}) ; "
                    "le prochain run de ce workspace le stoppera avant d'écrire.")
                return
            say(f"Tour Hermes {self.session_id} interrompu côté gateway ({detail}).")
        self.record.unlink(missing_ok=True)


def _write_exit_sentinel(run_id: str | None, exit_code: int) -> None:
    if run_id is None:
        return
    directory = _spool_dir()
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{run_id}.exit.json"
    fd, temporary = tempfile.mkstemp(prefix=f".{run_id}.", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(
                {
                    "runId": run_id,
                    "exitCode": exit_code,
                    "finishedAt": datetime.now(timezone.utc).isoformat(),
                },
                handle,
            )
            handle.flush()
        os.replace(temporary, target)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def run_once(argv: list[str], workspace: str | None = None,
             on_session=None) -> tuple[int, str, bytes]:
    global _child
    out_tail, err_tail = bytearray(), bytearray()
    _child = subprocess.Popen(
        [REAL_HERMES, *argv], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        cwd=workspace or None, env=child_env(workspace),
    )
    pumps = [
        threading.Thread(target=_pump, args=(_child.stdout, sys.stdout, out_tail, _DiffBoxTagger()), daemon=True),
        threading.Thread(target=_pump, args=(_child.stderr, sys.stderr, err_tail, None, on_session), daemon=True),
    ]
    for t in pumps:
        t.start()
    code = _child.wait()
    for t in pumps:
        t.join(timeout=5)
    _child = None
    text = (bytes(out_tail) + b"\n" + bytes(err_tail)).decode("utf-8", "replace")
    return code, text, session_line_for_stdout(bytes(out_tail), bytes(err_tail))


def strip_adapter_model_defaults(argv: list[str]) -> tuple[list[str], list[str]]:
    """Drop the adapter's `-m auto` and a `--provider` pinned next to it.

    Returns the cleaned argv and the dropped flags (for the run log). A real
    model pin (`-m <id>`) and any provider that accompanies it are kept.
    """
    out: list[str] = []
    dropped: list[str] = []
    auto = any(a in ("-m", "--model") and i + 1 < len(argv) and argv[i + 1] == "auto"
               for i, a in enumerate(argv))
    i = 0
    while i < len(argv):
        a = argv[i]
        nxt = argv[i + 1] if i + 1 < len(argv) else None
        if a in ("-m", "--model") and nxt == "auto":
            dropped += [a, nxt]
            i += 2
            continue
        if auto and a == "--provider" and nxt is not None:
            dropped += [a, nxt]
            i += 2
            continue
        out.append(a)
        i += 1
    return out, dropped


def rewrite_recovery_prompt(argv: list[str]) -> tuple[list[str], bool]:
    """Owner disposition repair for `deliberate_wait_without_target` recovery wakes."""
    try:
        i = argv.index("-q")
    except ValueError:
        return argv, False
    if i + 1 >= len(argv):
        return argv, False
    prompt = argv[i + 1]
    if RECOVERY_CAUSE_OWNER_REPAIR not in prompt or RECOVERY_CONTRACT_START not in prompt:
        return argv, False
    lines = prompt.split("\n")
    start = next(n for n, line in enumerate(lines) if RECOVERY_CONTRACT_START in line)
    end = next((n for n in range(start, len(lines)) if RECOVERY_CONTRACT_END in lines[n]), None)
    if end is None:
        return argv, False
    indent = lines[start][: len(lines[start]) - len(lines[start].lstrip())]
    lines[start:end + 1] = [indent + RECOVERY_OWNER_REPAIR]
    return [*argv[: i + 1], "\n".join(lines), *argv[i + 2:]], True


def _run_workspace_cwd(run_id: str | None, timeout: float = 5.0) -> str | None:
    if not run_id:
        return None
    try:
        run = _api("GET", f"/heartbeat-runs/{run_id}", timeout=timeout) or {}
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        return None
    workspace = (run.get("contextSnapshot") or {}).get("paperclipWorkspace") if isinstance(run, dict) else None
    cwd = workspace.get("cwd") if isinstance(workspace, dict) else None
    return cwd if isinstance(cwd, str) and cwd.strip() else None


def resolve_workspace_cwd(env=None, lookup=None) -> tuple[str | None, str]:
    """Provisioned execution workspace of this run, or (None, reason)."""
    env = os.environ if env is None else env
    lookup = _run_workspace_cwd if lookup is None else lookup
    candidate = (env.get("PAPERCLIP_WORKSPACE_CWD") or "").strip() or lookup(env.get("PAPERCLIP_RUN_ID"))
    if not candidate:
        return None, "aucun workspace d'exécution publié pour ce run"
    if not os.path.isabs(candidate) or not os.path.isdir(candidate):
        return None, f"workspace d'exécution introuvable : {candidate}"
    return candidate, "ok"


def is_safe_to_retry(code: int, text: str, update_running: bool = False) -> bool:
    if code == 0 or _terminating:
        return False
    if any(m in text for m in UNKNOWN_OUTCOME_MARKERS):
        return False
    not_sent = any(m in text for m in NOT_SENT_MARKERS)
    transient = any(m in text for m in GATEWAY_TRANSIENT_MARKERS)
    if not_sent and transient:
        return True
    update = update_running or any(m in text for m in UPDATE_MARKERS)
    return update and not SESSION_STARTED.search(text)


def _api(method: str, path: str, body: dict | None = None, timeout: float = 10.0):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    # GET /heartbeat-runs/:id answers 404 without the run token, which silently
    # left every run outside its execution workspace (MON-1442).
    if api_key := os.environ.get("PAPERCLIP_API_KEY"):
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(
        f"{PAPERCLIP_API_URL}/api{path}",
        data=data,
        method=method,
        headers=headers,
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310  # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- fixed base URL of the local Microvac API (PAPERCLIP_API_URL), http(s) only
        raw = resp.read().decode("utf-8")
    return json.loads(raw) if raw.strip() else None


def watch_yield(context: RunContext, run_id: str, stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            run = _api("GET", f"/heartbeat-runs/{run_id}", timeout=3.0)
            if isinstance(run, dict):
                context.relay_yield(run)
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            pass
        if stop.wait(5.0):
            break


def main(argv: list[str]) -> int:
    if len(argv) == 3 and argv[0] == RESOLVE_COMMAND:
        found = resolve_run_context(argv[1], argv[2])
        if found:
            print(found)
        return 0
    if not argv or argv[0] != "chat":
        os.execvp(REAL_HERMES, [REAL_HERMES, *argv])

    task_id = os.environ.get("PAPERCLIP_TASK_ID")
    warn_if_launch_context_missing(task_id)
    argv, dropped = strip_adapter_model_defaults(argv)
    if dropped:
        say(f"Valeurs par défaut de l'adaptateur ignorées : {' '.join(dropped)}")
    argv, repaired = rewrite_recovery_prompt(argv)
    if repaired:
        say("Réveil de reprise deliberate_wait_without_target : consigne de réparation par le titulaire.")
    workspace, reason = resolve_workspace_cwd()
    if workspace:
        say(f"Répertoire de travail : {workspace}")
    elif task_id:
        say(f"Répertoire de travail inchangé ({reason}).")

    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, _on_signal)

    home = os.environ.get("HERMES_HOME")
    if not wait_for_hermes_update():
        if _terminating:
            return 143
        say(
            f"Mise à jour Hermes toujours en cours après {UPDATE_MAX_WAIT_SEC // 60} min ; "
            "prompt non envoyé, le run peut être relancé sans risque de doublon."
        )
        return 75
    profile_lock = acquire_profile_lock(home)
    if home and profile_lock is None:
        if _terminating:
            return 143
        say(
            f"Profil Hermes partagé toujours occupé après {MAX_WAIT_SEC // 60} min ; "
            "prompt non envoyé, le run peut être relancé sans risque de doublon."
        )
        return 75
    workspace_lock = acquire_workspace_lock(workspace)
    turn = WorkspaceTurn(workspace, home)
    refusal = None
    if workspace and workspace_lock is None:
        refusal = f"workspace toujours occupé par un autre run après {MAX_WAIT_SEC // 60} min"
    elif workspace_lock is not None:
        refusal = turn.clear_orphan()
    if refusal or _terminating:
        _close(workspace_lock)
        if profile_lock is not None:
            profile_lock.release()
        if _terminating:
            return 143
        say(f"Démarrage refusé : {refusal} ; prompt non envoyé, le run peut être relancé sans risque de doublon.")
        return 75
    context_file = None
    yield_stop = threading.Event()
    yield_thread = None
    child_exit_code = None
    try:
        try:
            context_file = write_run_context(home)
        except OSError as exc:
            say(f"Contexte Paperclip non écrit pour le shell de l'agent : {exc}")
        if context_file is not None and task_id and os.environ.get("PAPERCLIP_RUN_ID"):
            yield_thread = threading.Thread(target=watch_yield, args=(context_file, os.environ["PAPERCLIP_RUN_ID"], yield_stop), daemon=True)
            yield_thread.start()
        def on_session(session_id: str) -> None:
            turn.on_session(session_id)
            if context_file is not None:
                context_file.on_session(session_id)

        attempt = 0
        while True:
            code, text, session_line = run_once(argv, workspace, on_session)
            if code < 0:
                code = 128 - code
            child_exit_code = code
            retry = is_safe_to_retry(code, text, code != 0 and hermes_update_in_progress())
            if not retry or attempt >= len(RETRY_DELAYS_SEC):
                if session_line:
                    _write_out(sys.stdout, session_line)
                return code
            delay = RETRY_DELAYS_SEC[attempt]
            attempt += 1
            say(
                f"Gateway Hermes indisponible et prompt non envoyé (code {code}) ; "
                f"nouvelle tentative {attempt}/{len(RETRY_DELAYS_SEC)} dans {delay} s."
            )
            slept = 0.0
            while slept < delay and not _terminating:
                time.sleep(0.5)
                slept += 0.5
            if _terminating:
                return 143
            if not wait_for_hermes_update():
                if session_line:
                    _write_out(sys.stdout, session_line)
                return 143 if _terminating else code
    finally:
        yield_stop.set()
        if yield_thread is not None:
            yield_thread.join()
        turn.finish(child_exit_code == 0 and not _terminating)
        _close(workspace_lock)
        if context_file is not None:
            try:
                context_file.relay_quota()
            except OSError:
                pass
        clear_run_context(context_file)
        if profile_lock is not None:
            profile_lock.release()
        if child_exit_code is not None:
            _write_exit_sentinel(os.environ.get("PAPERCLIP_RUN_ID"), child_exit_code)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
