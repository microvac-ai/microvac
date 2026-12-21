"""Behavioural tests for runtime/hermes-run-guard.py (run: python3 -m pytest runtime/tests -q)."""
from __future__ import annotations

import importlib.util
import json
import os
import select
import subprocess
import sys
import textwrap
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest

WRAPPER = Path(__file__).resolve().parents[1] / "hermes-run-guard.py"


def make_fake_hermes(tmp: Path, body: str) -> Path:
    fake = tmp / "fake-hermes"
    fake.write_text("#!/usr/bin/env python3\nimport os, sys, time, pathlib\n" + textwrap.dedent(body))
    fake.chmod(0o755)
    return fake


def env_for(tmp: Path, fake: Path, **extra: str) -> dict:
    # Sans le contexte du run qui lance la suite (pre-commit dans un run Paperclip) : hérité,
    # il fausse le verrou de profil (deux faux runs simultanés constatés, MON-1609).
    env = {k: v for k, v in os.environ.items() if not k.startswith("PAPERCLIP_")}
    env.update(
        PAPERCLIP_REAL_HERMES=str(fake),
        PAPERCLIP_RUN_SLOT_LOCK_DIR=str(tmp / "locks"),
        PAPERCLIP_RUN_SLOT_MAX_WAIT_SEC="30",
        PAPERCLIP_HERMES_INSTALL_ROOT=str(tmp / "hermes-install"),
    )
    env.update(extra)
    return env


def run(args, env, timeout=60):
    return subprocess.run([sys.executable, str(WRAPPER), *args], env=env, capture_output=True, text=True, timeout=timeout)


def assert_exit_sentinel(tmp_path: Path, run_id: str, exit_code: int) -> dict:
    path = tmp_path / "locks" / "orphaned-output" / f"{run_id}.exit.json"
    payload = json.loads(path.read_text())
    assert set(payload) == {"runId", "exitCode", "finishedAt"}
    assert payload["runId"] == run_id and isinstance(payload["runId"], str)
    assert payload["exitCode"] == exit_code and isinstance(payload["exitCode"], int)
    assert isinstance(payload["finishedAt"], str)
    finished_at = datetime.fromisoformat(payload["finishedAt"])
    assert finished_at.tzinfo == timezone.utc
    return payload


def test_chat_success_writes_exit_sentinel_without_orphaned_output(tmp_path):
    run_id = "run-normal"
    fake = make_fake_hermes(tmp_path, "sys.exit(0)\n")
    res = run(["chat", "-q", "hello"], env_for(tmp_path, fake, PAPERCLIP_RUN_ID=run_id))

    assert res.returncode == 0
    assert_exit_sentinel(tmp_path, run_id, 0)
    assert not list((tmp_path / "locks" / "orphaned-output").glob(f"{run_id}.*.log"))


def test_exit_sentinel_uses_atomic_replace(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("hermes_run_guard", WRAPPER)
    assert spec is not None
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)

    run_id = "run-atomic"
    spool_dir = tmp_path / "spool"
    monkeypatch.setenv("PAPERCLIP_RUN_ID", run_id)
    monkeypatch.setenv("PAPERCLIP_RUN_SPOOL_DIR", str(spool_dir))
    monkeypatch.delenv("HERMES_HOME", raising=False)
    monkeypatch.setattr(module, "resolve_workspace_cwd", lambda: (None, "test"))
    monkeypatch.setattr(module, "acquire_profile_lock", lambda _home: None)
    monkeypatch.setattr(module, "write_run_context", lambda _home: None)
    monkeypatch.setattr(module, "run_once", lambda _argv, _workspace, _on_session=None: (0, "", b""))
    monkeypatch.setattr(module.signal, "signal", lambda *_args: None)
    real_replace = os.replace
    replacements = []

    def record_replace(source, destination):
        replacements.append((Path(source), Path(destination)))
        real_replace(source, destination)

    monkeypatch.setattr(os, "replace", record_replace)
    assert module.main(["chat"]) == 0

    final_path = spool_dir / f"{run_id}.exit.json"
    assert len(replacements) == 1
    source, destination = replacements[0]
    assert destination == final_path
    assert source.parent == final_path.parent and source != final_path
    assert final_path.exists()


def test_non_chat_invocation_passes_through(tmp_path):
    fake = make_fake_hermes(tmp_path, "print('hermes 9.9', sys.argv[1:]); sys.exit(3)\n")
    res = run(["--version"], env_for(tmp_path, fake))
    assert res.returncode == 3
    assert "hermes 9.9" in res.stdout
    assert not (tmp_path / "locks").exists(), "--version must not take a slot"


def test_chat_success_streams_output_and_exit_code(tmp_path):
    fake = make_fake_hermes(tmp_path, "print('agent output'); print('noise', file=sys.stderr); sys.exit(0)\n")
    res = run(["chat", "-q", "hello"], env_for(tmp_path, fake))
    assert res.returncode == 0
    assert "agent output" in res.stdout
    assert "noise" in res.stderr


def test_wrapper_lines_are_filtered_from_agent_response(tmp_path):
    """The Hermes adapter turns stdout into the issue comment; it drops lines
    starting with `[hermes]`. Guard diagnostics must never leak into it."""
    holder_fake = make_fake_hermes(tmp_path, "time.sleep(2); print('holder'); sys.exit(0)\n")
    env = env_for(tmp_path, holder_fake, HERMES_HOME=str(tmp_path / "profile-shared"))
    holder = subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", "a"],
                              env={**env, "PAPERCLIP_AGENT_ID": "agent-a"},
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(0.7)
    res = run(["chat", "-q", "b"], {**env, "PAPERCLIP_AGENT_ID": "agent-b"})
    holder.communicate(timeout=30)
    wrapper_lines = [l for l in res.stdout.splitlines() if "run-guard" in l]
    assert wrapper_lines, "queueing must be reported in the run log"
    assert all(l.startswith("[hermes] ") for l in wrapper_lines), wrapper_lines


def test_retries_when_prompt_was_not_sent_during_drain(tmp_path, monkeypatch):
    counter = tmp_path / "count"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        p = pathlib.Path({str(counter)!r})
        n = int(p.read_text()) if p.exists() else 0
        p.write_text(str(n + 1))
        if n == 0:
            print("Hermes n'a pas pu établir la connexion au modèle : Gateway draining: not_ready.")
            print("Votre message n'a pas été envoyé. Exécutez `hermes doctor`")
            sys.exit(1)
        print('done on retry'); sys.exit(0)
        """,
    )
    # Shrink the first retry delay by patching through env-free import is not possible
    # in a subprocess; the first delay (15 s) is acceptable for a behavioural test.
    res = run(["chat", "-q", "x"], env_for(tmp_path, fake), timeout=90)
    assert res.returncode == 0, res.stdout + res.stderr
    assert counter.read_text() == "2"
    assert "nouvelle tentative 1/" in res.stdout
    assert "done on retry" in res.stdout


def test_never_retries_unknown_outcome(tmp_path):
    counter = tmp_path / "count"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        p = pathlib.Path({str(counter)!r})
        n = int(p.read_text()) if p.exists() else 0
        p.write_text(str(n + 1))
        print("Erreur : Gateway disconnected; turn outcome is unknown. Your message was not sent? Gateway draining", file=sys.stderr)
        sys.exit(1)
        """,
    )
    res = run(["chat", "-q", "x"], env_for(tmp_path, fake))
    assert res.returncode == 1
    assert counter.read_text() == "1"


def test_never_retries_ordinary_failure(tmp_path):
    counter = tmp_path / "count"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        p = pathlib.Path({str(counter)!r})
        n = int(p.read_text()) if p.exists() else 0
        p.write_text(str(n + 1))
        print('Traceback: boom'); sys.exit(1)
        """,
    )
    res = run(["chat", "-q", "x"], env_for(tmp_path, fake))
    assert res.returncode == 1
    assert counter.read_text() == "1"


def hold_update_lock(tmp: Path, seconds: float) -> subprocess.Popen:
    """Stand-in for `hermes update`: exclusive flock on <install>/.git/hermes-update.lock."""
    lock = tmp / "hermes-install" / ".git" / "hermes-update.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    ready = tmp / "update-ready"
    holder = subprocess.Popen([sys.executable, "-c", textwrap.dedent(f"""
        import fcntl, pathlib, time
        f = open({str(lock)!r}, "a+")
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        f.write("4242\\n"); f.flush()
        pathlib.Path({str(ready)!r}).touch()
        time.sleep({seconds})
        """)])
    deadline = time.monotonic() + 10
    while not ready.exists() and time.monotonic() < deadline:
        time.sleep(0.02)
    return holder


def test_update_probe_reads_hermes_checkout_lock(tmp_path):
    module = _load_wrapper()
    root = tmp_path / "hermes-install"
    assert module.hermes_update_in_progress(root) is False, "no lock file: no update"
    holder = hold_update_lock(tmp_path, 30)
    try:
        assert module.update_lock_path(root) == root / ".git" / "hermes-update.lock"
        assert module.hermes_update_in_progress(root) is True
    finally:
        holder.kill()
        holder.wait()
    assert module.hermes_update_in_progress(root) is False, "a released lock file is no update"


def test_launch_waits_for_running_hermes_update(tmp_path):
    """MON-1528: a launch during `hermes update` failed in 150 ms and burned a run."""
    launched = tmp_path / "launched-at"
    fake = make_fake_hermes(tmp_path, f"pathlib.Path({str(launched)!r}).write_text(str(time.time())); print('ok')\n")
    holder = hold_update_lock(tmp_path, 3)
    released_after = time.time() + 2
    res = run(["chat", "-q", "x"], env_for(tmp_path, fake))
    holder.wait()
    assert res.returncode == 0, res.stdout + res.stderr
    assert float(launched.read_text()) >= released_after
    assert "Mise à jour Hermes en cours" in res.stdout
    assert "Mise à jour Hermes terminée" in res.stdout


def test_gives_up_with_tempfail_when_update_outlasts_budget(tmp_path):
    launched = tmp_path / "launched"
    fake = make_fake_hermes(tmp_path, f"pathlib.Path({str(launched)!r}).touch()\n")
    holder = hold_update_lock(tmp_path, 30)
    try:
        res = run(["chat", "-q", "x"], env_for(tmp_path, fake, PAPERCLIP_HERMES_UPDATE_MAX_WAIT_SEC="1"))
    finally:
        holder.kill()
        holder.wait()
    assert res.returncode == 75
    assert "prompt non envoyé" in res.stdout
    assert not launched.exists()


def test_retries_launch_refused_by_update_paused_gateway(tmp_path):
    """Exact output of run a98360e9 (10/12): no session, gateway paused for the update."""
    counter = tmp_path / "count"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        p = pathlib.Path({str(counter)!r})
        n = int(p.read_text()) if p.exists() else 0
        p.write_text(str(n + 1))
        if n == 0:
            print("hermes: source-update completion failed: an update is still running; wait for it to exit, then relaunch Hermes", file=sys.stderr)
            print("Error: Gateway draining: update_paused", file=sys.stderr)
            print("session_id:", file=sys.stderr)
            print('{{"type": "result", "session_id": "", "exit_code": 1, "error": "Gateway draining: update_paused"}}')
            sys.exit(1)
        print('done after update'); sys.exit(0)
        """,
    )
    res = run(["chat", "-q", "x"], env_for(tmp_path, fake), timeout=90)
    assert res.returncode == 0, res.stdout + res.stderr
    assert counter.read_text() == "2"


@pytest.mark.parametrize(
    ("text", "update_running", "expected"),
    [
        ("Error: Gateway draining: update_paused\nsession_id:\n", False, True),
        ("ImportError: cannot import name 'UPLOAD_PACK_ARGS'", True, True),
        ("ImportError: cannot import name 'UPLOAD_PACK_ARGS'", False, False),
        ("an update is still running\nsession_id: 20261210_abc\n", False, False),
        ('an update is still running\n{"session_id": "20261210_abc"}', True, False),
        ("update_paused; turn outcome is unknown", True, False),
    ],
)
def test_update_retry_requires_no_started_session(text, update_running, expected):
    assert _load_wrapper().is_safe_to_retry(1, text, update_running) is expected


def test_profile_lock_serializes_runs_sharing_one_hermes_home(tmp_path):
    """MON-1030: two Paperclip identities sharing one Hermes profile (e.g.
    general-lead-dev) must never run Hermes concurrently, even with free slots."""
    active = tmp_path / "active"
    peak = tmp_path / "peak"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        import fcntl
        lock = open({str(tmp_path / 'm')!r}, 'a+')
        def bump(d):
            fcntl.flock(lock, fcntl.LOCK_EX)
            a = pathlib.Path({str(active)!r}); pk = pathlib.Path({str(peak)!r})
            n = (int(a.read_text()) if a.exists() else 0) + d
            a.write_text(str(n))
            if n > (int(pk.read_text()) if pk.exists() else 0): pk.write_text(str(n))
            fcntl.flock(lock, fcntl.LOCK_UN)
        bump(1); time.sleep(1.5); bump(-1); print('ok')
        """,
    )
    env = env_for(tmp_path, fake, HERMES_HOME=str(tmp_path / "profile-general-lead-dev"))
    procs = [
        subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", str(i)], env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        for i in range(3)
    ]
    outs = [p.communicate(timeout=60) for p in procs]
    assert all(p.returncode == 0 for p in procs), outs
    assert peak.read_text() == "1", "shared-profile runs must never overlap"
    assert any("Profil Hermes partagé" in o for o, _ in outs)


def test_sigterm_reaches_child_and_releases_profile(tmp_path):
    home = str(tmp_path / "profile-shared")
    fake = make_fake_hermes(tmp_path, "time.sleep(30)\n")
    env = env_for(tmp_path, fake, HERMES_HOME=home, PAPERCLIP_AGENT_ID="agent-a")
    p = subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", "a"], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    time.sleep(1.5)
    os.killpg(p.pid, 15)
    p.communicate(timeout=15)
    assert p.returncode in (143, -15)
    fast = make_fake_hermes(tmp_path, "print('next')\n")
    res = run(["chat", "-q", "b"], env_for(tmp_path, fast, HERMES_HOME=home, PAPERCLIP_AGENT_ID="agent-b",
                                           PAPERCLIP_RUN_SLOT_MAX_WAIT_SEC="3"))
    assert res.returncode == 0


def test_global_run_cap_is_left_to_microvac(tmp_path):
    """MICROVAC_MAX_CONCURRENT_RUNS caps runs; the guard never queues distinct profiles."""
    fake = make_fake_hermes(tmp_path, "time.sleep(1.5); print('ok')\n")
    base_env = env_for(tmp_path, fake)
    started = time.monotonic()
    procs = [
        subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", str(i)],
                         env={**base_env, "HERMES_HOME": str(tmp_path / f"profile-{i}")},
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        for i in range(5)
    ]
    outs = [p.communicate(timeout=60) for p in procs]
    assert all(p.returncode == 0 for p in procs), outs
    assert time.monotonic() - started < 6, "five distinct profiles must run side by side"
    assert not any("file d'attente" in o for o, _ in outs)


def test_run_survives_its_reader_dying(tmp_path):
    """A Microvac update restarts the server, which adopts the run process but not
    its stdout pipe. The wrapper must outlive the broken pipe so the agent finishes
    its work, and keep the rest of the output in a spool file (MON-1168 follow-up:
    all 4 adopted runs died within 2 min of the 23:41 restart)."""
    go = tmp_path / "go"
    done = tmp_path / "done"
    fake = make_fake_hermes(
        tmp_path,
        f"""
        print('before restart', flush=True)
        deadline = time.monotonic() + 10
        while not pathlib.Path({str(go)!r}).exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        for i in range(2000):
            print('after restart line', i, flush=True)
            print('err line', i, file=sys.stderr, flush=True)
        pathlib.Path({str(done)!r}).touch()
        print('session_id: s-123', flush=True)
        sys.exit(7)
        """,
    )
    env = {**env_for(tmp_path, fake), "HERMES_HOME": str(tmp_path / "profile"), "PAPERCLIP_RUN_ID": "run-abc"}
    proc = subprocess.Popen(
        [sys.executable, str(WRAPPER), "chat", "-q", "x"],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    fd = proc.stdout.fileno()
    seen = b""
    deadline = time.monotonic() + 10
    while b"before restart" not in seen and time.monotonic() < deadline:
        readable, _, _ = select.select([fd], [], [], 0.1)
        if readable:
            seen += os.read(fd, 65536)
    assert b"before restart" in seen
    proc.stdout.close()  # the old server process is gone
    proc.stderr.close()
    go.touch()
    assert proc.wait(timeout=30) == 7
    assert done.exists(), "the agent was killed before finishing"
    assert_exit_sentinel(tmp_path, "run-abc", 7)
    spool = tmp_path / "locks" / "orphaned-output"
    text = "".join(p.read_text() for p in spool.glob("run-abc*"))
    assert "after restart line 1999" in text
    assert "err line 1999" in text


def _load_wrapper():
    spec = importlib.util.spec_from_file_location("hermes_run_guard", WRAPPER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _sourced(path: Path, *names: str) -> dict:
    script = f"set -e; . {path}; " + "; ".join(f'printf "%s\\0" "${{{n}-__unset__}}"' for n in names)
    out = subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=True).stdout
    return dict(zip(names, out.split("\0")))


def test_run_context_carries_agent_bound_env_that_the_gateway_drops(tmp_path):
    """Microvac resolves an agent's secret bindings into the wrapper's env, but the
    multiplexed Hermes gateway never forwards a client's secret-looking variables
    to the session's tools (MON-1272, MON-1314). They must reach the terminal
    through the per-run context file, like PAPERCLIP_API_KEY."""
    module = _load_wrapper()
    parent = {"PATH": "/usr/bin", "HOME": "/home/hermes", "SHARED": "same", "NOTIFY_SOCKET": "/run/x",
              "PAPERCLIP_AGENT_JWT_SECRET": "server-signing-key"}
    env = {
        **{k: v for k, v in parent.items() if k != "NOTIFY_SOCKET"},
        "PATH": "/usr/bin:/added/by/adapter",
        "PAPERCLIP_API_KEY": "run-token",
        "PAPERCLIP_RUNTIME_TOOLS_TOKEN": "tools-token",
        "PAPERCLIP_RUNTIME_TOOLS_CONNECTIONS_SEARCH_URL": "http://127.0.0.1:3100/api/runtime-tools/connections/search",
        "PAPERCLIP_RUNTIME_TOOLS_GUIDANCE": "long guidance",
        "HERMES_HOME": str(tmp_path),
        "HERMES_EPHEMERAL_SYSTEM_PROMPT": "huge prompt",
        "OVH_APPLICATION_SECRET": "s3cr'et $(rm -rf /)",
        "ovh_consumer_key": "consumer",
        "not-an-identifier": "x",
    }
    path = _session_file(module, tmp_path, env, parent)
    assert oct(path.stat().st_mode & 0o777) == "0o600"
    got = _sourced(path, "PAPERCLIP_API_KEY", "OVH_APPLICATION_SECRET", "ovh_consumer_key",
                   "OVH_CONSUMER_KEY", "SHARED", "PATH", "HERMES_EPHEMERAL_SYSTEM_PROMPT",
                   "PAPERCLIP_RUNTIME_TOOLS_TOKEN", "PAPERCLIP_RUNTIME_TOOLS_CONNECTIONS_SEARCH_URL",
                   "PAPERCLIP_RUNTIME_TOOLS_GUIDANCE")
    assert got["PAPERCLIP_API_KEY"] == "run-token"
    assert got["OVH_APPLICATION_SECRET"] == "s3cr'et $(rm -rf /)"
    assert got["ovh_consumer_key"] == "consumer"
    # Microvac's secret scope names the variable after the secret's lowercase key;
    # the conventional upper-case name is exported too so scripts find it.
    assert got["OVH_CONSUMER_KEY"] == "consumer"
    # Inherited from the server, Hermes' own control vars and other PAPERCLIP_* stay out.
    assert got["SHARED"] == "__unset__"
    assert "export PATH=" not in path.read_text()
    assert got["HERMES_EPHEMERAL_SYSTEM_PROMPT"] == "__unset__"
    assert got["PAPERCLIP_RUNTIME_TOOLS_GUIDANCE"] == "__unset__"
    # `microvac connections search|request` reads the run's runtime-tools pair (MON-1382).
    assert got["PAPERCLIP_RUNTIME_TOOLS_TOKEN"] == "tools-token"
    assert got["PAPERCLIP_RUNTIME_TOOLS_CONNECTIONS_SEARCH_URL"].endswith("/connections/search")
    assert "not-an-identifier" not in path.read_text()
    assert "server-signing-key" not in path.read_text()


def test_bound_env_upper_alias_never_overrides_an_explicit_binding(tmp_path):
    module = _load_wrapper()
    server = {"PAPERCLIP_AGENT_JWT_SECRET": "k"}
    env = {**server, "ovh_consumer_key": "from-scope", "OVH_CONSUMER_KEY": "from-agent-config"}
    path = _session_file(module, tmp_path, env, server)
    assert _sourced(path, "OVH_CONSUMER_KEY")["OVH_CONSUMER_KEY"] == "from-agent-config"


def test_bound_env_is_empty_when_the_parent_env_cannot_be_read(tmp_path):
    module = _load_wrapper()
    env = {"OVH_APPLICATION_KEY": "k", "PAPERCLIP_RUN_ID": "r"}
    path = _session_file(module, tmp_path, env, None)
    text = path.read_text()
    assert "PAPERCLIP_RUN_ID" in text and "OVH_APPLICATION_KEY" not in text


def test_bound_env_is_empty_when_the_parent_is_not_the_paperclip_server(tmp_path):
    """A wrapper re-parented to init or a shell must not export what it inherited."""
    module = _load_wrapper()
    env = {"PAPERCLIP_AGENT_JWT_SECRET": "k", "INHERITED_TOKEN": "t", "PAPERCLIP_RUN_ID": "r"}
    for parent in ({}, {"PAPERCLIP_AGENT_JWT_SECRET": "other"}):
        path = _session_file(module, tmp_path, env, parent)
        assert "INHERITED_TOKEN" not in path.read_text()


def test_bound_env_leaves_out_the_github_launcher_plumbing(tmp_path):
    """The server's managed GitHub launcher adds git/gh/ssh and shell-init variables to the
    wrapper's env; exported into every shell they would hijack the terminal (MON-1314 run)."""
    module = _load_wrapper()
    server = {"PAPERCLIP_AGENT_JWT_SECRET": "k"}
    plumbing = {"BASH_ENV": "/l/bashenv", "ZDOTDIR": "/l", "GH_TOKEN": "t", "GITHUB_TOKEN": "t",
                "GIT_ASKPASS": "/l/askpass", "GIT_CONFIG_GLOBAL": "/l/gitconfig", "SSH_AUTH_SOCK": "/l/s",
                "TMP": "/run/tmp", "TEMP": "/run/tmp", "VIPSHOME": "/v"}
    env = {**server, **plumbing, "STUDIO_MAIL_ADDRESS": "a@b"}
    text = _session_file(module, tmp_path, env, server).read_text()
    assert "export STUDIO_MAIL_ADDRESS=" in text
    for name in plumbing:
        assert f"export {name}=" not in text


def test_session_relay_only_for_requested_secondary(tmp_path):
    import importlib.util
    import json

    spec = importlib.util.spec_from_file_location("relay_slot", WRAPPER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    context = module.write_run_context(str(tmp_path), env={}, parent_env=None)
    context.on_session("local-test")
    target = tmp_path / "paperclip-runs" / "local-test.yield.json"
    context.relay_yield({"slotClass": "primary", "yieldRequestedAt": "a", "yieldDeadlineAt": "b"})
    assert not target.exists()
    context.relay_yield({"slotClass": "secondary", "yieldRequestedAt": "a", "yieldDeadlineAt": "b"})
    assert json.loads(target.read_text()) == {"yieldRequestedAt": "a", "yieldDeadlineAt": "b"}
    context.close()
    assert not target.exists()


def test_quota_readings_of_the_gateway_hook_are_relayed_on_stderr(tmp_path):
    """ADR Microvac 0041 : le hook du gateway écrit `<session>.quota.jsonl`, le garde le relaie."""
    import importlib.util
    import json

    spec = importlib.util.spec_from_file_location("relay_quota", WRAPPER)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    context = module.write_run_context(str(tmp_path), env={}, parent_env=None)
    context.on_session("local-test")
    readings = tmp_path / "paperclip-runs" / "local-test.quota.jsonl"
    snapshot = {"version": 1, "fetchedAt": "2026-12-21T10:00:00Z", "accounts": []}
    readings.write_text(
        json.dumps({"phase": "start", "snapshot": snapshot}) + "\n"
        + "not json\n"
        + json.dumps({"phase": "middle", "snapshot": snapshot}) + "\n"
        + json.dumps({"phase": "end", "snapshot": snapshot}) + "\n"
    )
    written = []
    assert context.relay_quota(written.append) == 2
    lines = b"".join(written).decode().splitlines()
    assert [line.split(" ", 1)[0] for line in lines] == ["MICROVAC_QUOTA", "MICROVAC_QUOTA"]
    assert [json.loads(line.split(" ", 1)[1])["phase"] for line in lines] == ["start", "end"]
    assert not readings.exists()
    readings.write_text(json.dumps({"phase": "end", "snapshot": snapshot}) + "\n")
    context.close()
    assert not readings.exists()


def test_yield_watcher_relays_api_response(tmp_path, monkeypatch):
    import importlib.util
    import threading

    spec = importlib.util.spec_from_file_location("relay_watch", WRAPPER)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    context = module.write_run_context(str(tmp_path), env={}, parent_env=None)
    context.on_session("local-test")
    stop = threading.Event()
    def api(method, path, timeout):
        assert (method, path) == ("GET", "/heartbeat-runs/run-1")
        stop.set()
        return {"slotClass": "secondary", "yieldRequestedAt": "a", "yieldDeadlineAt": "b"}
    monkeypatch.setattr(module, "_api", api)
    module.watch_yield(context, "run-1", stop)
    assert (tmp_path / "paperclip-runs" / "local-test.yield.json").exists()
    context.close()


def _session_file(module, tmp_path, env, parent_env):
    """The run context lands in paperclip-runs/<session>.env once Hermes names the session."""
    context = module.write_run_context(str(tmp_path), env=env, parent_env=parent_env)
    context.on_session("local-test")
    return tmp_path / module.RUN_CONTEXT_DIR / "local-test.env"


# --- MON-1617 : aucun tour Hermes vivant ne survit à son run sur un workspace ---

def make_turn_control(tmp: Path, exit_code: int, running: bool) -> tuple[Path, Path]:
    """Faux `hermes-turn-control` : journalise `HERMES_HOME argv` et répond l'état demandé."""
    calls = tmp / "turn-control.calls"
    script = tmp / "fake-turn-control"
    script.write_text(textwrap.dedent(f"""\
        #!/usr/bin/env python3
        import json, os, sys
        with open({str(calls)!r}, "a") as f:
            f.write(os.environ.get("HERMES_HOME", "") + " " + " ".join(sys.argv[1:]) + "\\n")
        print(json.dumps({{"sessionId": sys.argv[2], "found": True, "interrupted": True, "running": {running!r}}}))
        sys.exit({exit_code})
        """))
    script.chmod(0o755)
    return script, calls


def load_wrapper_module(tmp: Path, monkeypatch):
    monkeypatch.setenv("PAPERCLIP_RUN_SLOT_LOCK_DIR", str(tmp / "locks"))
    spec = importlib.util.spec_from_file_location("hermes_run_guard_turns", WRAPPER)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_killed_run_interrupts_its_gateway_turn(tmp_path):
    """Client tué pendant un tour : le wrapper interrompt le tour côté gateway (MON-1617)."""
    workspace = tmp_path / "ws"
    workspace.mkdir()
    home = tmp_path / "home"
    home.mkdir()
    control, calls = make_turn_control(tmp_path, 0, False)
    fake = make_fake_hermes(tmp_path, """\
        sys.stderr.write("Session: local-abc\\n"); sys.stderr.flush()
        time.sleep(30)
        """)
    env = env_for(tmp_path, fake, PAPERCLIP_WORKSPACE_CWD=str(workspace), HERMES_HOME=str(home),
                  PAPERCLIP_HERMES_TURN_CONTROL=str(control), PAPERCLIP_RUN_ID="run-killed")
    p = subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", "a"], env=env,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    deadline = time.monotonic() + 10
    records = tmp_path / "locks" / "workspace-turns"
    while time.monotonic() < deadline and not list(records.glob("*.json")):
        time.sleep(0.1)
    assert list(records.glob("*.json")), "le tour en cours doit être consigné pour son workspace"
    os.killpg(p.pid, 15)
    out, _ = p.communicate(timeout=20)
    assert p.returncode in (143, -15)
    assert calls.read_text().split() == [str(home), "stop", "local-abc", "6"]
    assert not list(records.glob("*.json")), "tour arrêté et confirmé : plus de trace"
    assert "Tour Hermes local-abc interrompu" in out.decode()


def test_clean_run_never_calls_turn_control(tmp_path):
    workspace = tmp_path / "ws"
    workspace.mkdir()
    control, calls = make_turn_control(tmp_path, 0, False)
    fake = make_fake_hermes(tmp_path, """\
        sys.stderr.write("Session: local-ok\\n")
        print("fini")
        """)
    env = env_for(tmp_path, fake, PAPERCLIP_WORKSPACE_CWD=str(workspace),
                  PAPERCLIP_HERMES_TURN_CONTROL=str(control))
    res = run(["chat", "-q", "a"], env)
    assert res.returncode == 0, res.stdout + res.stderr
    assert not calls.exists()
    assert not list((tmp_path / "locks" / "workspace-turns").glob("*.json"))


def test_start_refused_while_previous_turn_still_alive(tmp_path, monkeypatch):
    """Garde de démarrage : tour orphelin encore vivant -> refus lisible, prompt non envoyé."""
    workspace = tmp_path / "ws"
    workspace.mkdir()
    module = load_wrapper_module(tmp_path, monkeypatch)
    record = module.workspace_turn_record(str(workspace))
    record.parent.mkdir(parents=True, exist_ok=True)
    record.write_text(json.dumps({"sessionId": "local-orphan", "hermesHome": str(tmp_path / "other"),
                                  "runId": "run-old", "pid": 999999999, "workspace": str(workspace)}))
    control, calls = make_turn_control(tmp_path, 3, True)
    sent = tmp_path / "prompt-sent"
    fake = make_fake_hermes(tmp_path, f"pathlib.Path({str(sent)!r}).touch()\n")
    env = env_for(tmp_path, fake, PAPERCLIP_WORKSPACE_CWD=str(workspace),
                  PAPERCLIP_HERMES_TURN_CONTROL=str(control))
    res = run(["chat", "-q", "a"], env)
    assert res.returncode == 75
    assert not sent.exists(), "aucun prompt ne doit partir tant que le tour précédent vit"
    assert "local-orphan" in res.stdout and "run-old" in res.stdout and "prompt non envoyé" in res.stdout
    assert calls.read_text().split()[:3] == [str(tmp_path / "other"), "stop", "local-orphan"]
    assert record.exists(), "le tour toujours vivant reste consigné"


def test_start_stops_orphan_turn_then_runs(tmp_path, monkeypatch):
    workspace = tmp_path / "ws"
    workspace.mkdir()
    module = load_wrapper_module(tmp_path, monkeypatch)
    record = module.workspace_turn_record(str(workspace))
    record.parent.mkdir(parents=True, exist_ok=True)
    record.write_text(json.dumps({"sessionId": "local-orphan", "hermesHome": "", "runId": "run-old",
                                  "pid": 999999999, "workspace": str(workspace)}))
    control, calls = make_turn_control(tmp_path, 0, False)
    fake = make_fake_hermes(tmp_path, "print('ok')\n")
    env = env_for(tmp_path, fake, PAPERCLIP_WORKSPACE_CWD=str(workspace),
                  PAPERCLIP_HERMES_TURN_CONTROL=str(control))
    res = run(["chat", "-q", "a"], env)
    assert res.returncode == 0, res.stdout + res.stderr
    assert "stop local-orphan" in calls.read_text()
    assert not record.exists()


def test_second_run_waits_for_live_run_on_same_workspace(tmp_path):
    """Deux runs sur le même workspace ne se chevauchent jamais, même identité (MON-1617)."""
    workspace = tmp_path / "ws"
    workspace.mkdir()
    log = tmp_path / "log"
    fake = make_fake_hermes(tmp_path, f"""\
        q = sys.argv[sys.argv.index('-q') + 1]
        open({str(log)!r}, 'a').write('start ' + q + '\\n')
        time.sleep(2)
        open({str(log)!r}, 'a').write('end ' + q + '\\n')
        """)
    # Même identité : le verrou de profil laisse ses runs côte à côte (maxConcurrentRuns > 1).
    env = env_for(tmp_path, fake, PAPERCLIP_WORKSPACE_CWD=str(workspace),
                  HERMES_HOME=str(tmp_path / "home"), PAPERCLIP_AGENT_ID="agent-same")
    first = subprocess.Popen([sys.executable, str(WRAPPER), "chat", "-q", "a"], env=env,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline and not (log.exists() and "start a" in log.read_text()):
        time.sleep(0.05)
    second = run(["chat", "-q", "b"], env)
    first.communicate(timeout=20)
    assert first.returncode == 0 and second.returncode == 0, second.stdout + second.stderr
    assert log.read_text().split("\n")[:4] == ["start a", "end a", "start b", "end b"]
