"""Relevé du quota d'abonnement pour Microvac (ADR Microvac 0041).

Deux surfaces impriment le même instantané (section « Contract » de l'ADR) :

- la commande `hermes microvac quota --json`, que le serveur Microvac lance toutes les
  5 minutes par profil Hermes : l'instantané sur stdout, code 0 même quand un compte
  échoue (`error` renseigné, `windows` vide) ;
- les hooks de run : au début du tour (`pre_llm_call`, une fois par tour, y compris pour une
  session reprise par `--resume`, où `on_session_start` ne se déclenche pas) et à sa fin
  (`on_session_end`), une ligne `MICROVAC_QUOTA {"phase":…,"snapshot":…}`.

La lecture passe par `agent.account_usage.fetch_account_usage(provider, read_only=True)` de
Hermes, avec la clé de chaque identifiant passée explicitement : aucun jeton n'est
rafraîchi ni tourné, aucun modèle n'est appelé.

Canal des hooks. Dans un run Paperclip classique (CLI, `PAPERCLIP_*` dans l'environnement
du processus), la ligne part sur stderr et l'adaptateur la lit. Quand le tour tourne dans le
gateway (MON-1529 : `PAPERCLIP_*` absent du processus), stderr est celui du gateway : la
ligne est alors ajoutée à `$HERMES_HOME/paperclip-runs/<session>.quota.jsonl`, que le garde
de run (`runtime/hermes-run-guard.py`) relaie sur son stderr en fin de run. Les sous-agents
ne relèvent rien. Toute erreur est avalée : le relevé ne casse jamais un run.
"""
from __future__ import annotations

import contextvars
import hashlib
import inspect
import json
import os
import re
import sys
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

SNAPSHOT_VERSION = 1
LINE_PREFIX = "MICROVAC_QUOTA "
QUOTA_FILE_SUFFIX = ".quota.jsonl"
RUN_CONTEXT_DIR = "paperclip-runs"
# Borne d'attente du relevé de fin de tour (le relevé de début ne bloque pas le tour).
END_FETCH_DEADLINE_SEC = 20.0
SESSION_ID_SAFE = re.compile(r"^[A-Za-z0-9_.:-]{1,200}$")

FIVE_HOURS = 18000
SEVEN_DAYS = 604800
# Durée des fenêtres d'après les libellés que Hermes publie (Codex « Session »/« Weekly »,
# Anthropic « Current session »/« Current week »).
WINDOW_SECONDS_BY_LABEL = {
    "session": FIVE_HOURS,
    "current session": FIVE_HOURS,
    "weekly": SEVEN_DAYS,
    "current week": SEVEN_DAYS,
}
CODEX_WINDOWS = (("primary_window", "Session"), ("secondary_window", "Weekly"))
CODEX_LABELS_BY_SECONDS = {FIVE_HOURS: "Session", SEVEN_DAYS: "Weekly"}
# Fournisseurs lus même hors du pool, quand le profil y est connecté.
AMBIENT_PROVIDERS = ("openai-codex", "anthropic")


class HermesTooOld(RuntimeError):
    """Hermes n'a pas `fetch_account_usage` en lecture seule (release antérieure à mi-septembre 2026)."""


@dataclass(frozen=True)
class Credential:
    provider: str
    api_key: str
    base_url: Optional[str] = None


# ---------------------------------------------------------------------------
# Instantané (contrat)
# ---------------------------------------------------------------------------

def iso(value: Any) -> Optional[str]:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def window_key(window_sec: Optional[int], label: str) -> str:
    if window_sec == FIVE_HOURS:
        return "5h"
    if window_sec == SEVEN_DAYS:
        return "7d"
    if window_sec:
        return f"{window_sec}s"
    return label.strip().lower()


def _codex_seconds_by_label(raw: Any) -> dict[str, int]:
    """Libellé → durée des fenêtres Codex, d'après `limit_window_seconds` de la réponse brute."""
    found: dict[str, int] = {}
    rate_limit = raw.get("rate_limit") if isinstance(raw, dict) else None
    if not isinstance(rate_limit, dict):
        return found
    for key, fallback in CODEX_WINDOWS:
        window = rate_limit.get(key)
        seconds = window.get("limit_window_seconds") if isinstance(window, dict) else None
        if isinstance(seconds, (int, float)) and not isinstance(seconds, bool) and seconds > 0:
            label = CODEX_LABELS_BY_SECONDS.get(int(seconds), fallback)
            found.setdefault(label.lower(), int(seconds))
    return found


def snapshot_windows(snapshot: Any) -> list[dict]:
    """Fenêtres de compte d'un `AccountUsageSnapshot`. Les fenêtres limitées à une famille de
    modèles (`scope == "model"`, Anthropic Opus/Sonnet) n'épuisent jamais le compte : écartées."""
    raw_seconds = _codex_seconds_by_label(getattr(snapshot, "raw", None))
    windows: list[dict] = []
    for window in getattr(snapshot, "windows", ()) or ():
        if getattr(window, "scope", "account") != "account":
            continue
        used = getattr(window, "used_percent", None)
        if not isinstance(used, (int, float)) or isinstance(used, bool):
            continue
        label = str(getattr(window, "label", "") or "").strip()
        if not label:
            continue
        seconds = raw_seconds.get(label.lower()) or WINDOW_SECONDS_BY_LABEL.get(label.lower())
        windows.append({
            "key": window_key(seconds, label),
            "label": label,
            "windowSec": seconds,
            "usedPercent": round(float(used), 2),
            "resetsAt": iso(getattr(window, "reset_at", None)),
        })
    return windows


def account_entry(provider: str, snapshot: Any, error: Optional[str], identity: Optional[str] = None) -> dict:
    if snapshot is not None:
        identity = getattr(snapshot, "identity", None) or identity
        reason = getattr(snapshot, "unavailable_reason", None)
        if reason:
            error = str(reason)
    windows = [] if error or snapshot is None else snapshot_windows(snapshot)
    if snapshot is None and not error:
        error = "no usage reported"
    plan = getattr(snapshot, "plan", None) if snapshot is not None else None
    return {
        "provider": provider,
        "identity": str(identity) if identity else None,
        "plan": str(plan) if plan else None,
        "error": error[:200] if error else None,
        "windows": windows,
    }


# Lecture partagée entre profils. Les profils d'une machine partagent leurs comptes (un abonnement
# Claude derrière quinze profils) et l'endpoint d'usage limite par compte : le serveur relève
# chaque profil toutes les 5 minutes, et chaque tour de run relève au début et à la fin. Sans
# partage, Anthropic répond « Rate limited » et les runs n'ont plus de part Claude. Une lecture
# réussie d'un compte vaut donc pour tous les profils pendant SHARED_FRESH_SEC (aucun appel), et
# sert de repli, jusqu'à SHARED_FALLBACK_SEC, quand le compte répond par une erreur. Le cache ne
# contient que l'entrée du contrat (identité, fenêtres), jamais de jeton.
SHARED_FRESH_SEC = 60.0
SHARED_FALLBACK_SEC = 300.0
SHARED_CACHE_DIR = Path.home() / ".cache" / "microvac-guard" / "quota"


class AccountCache:
    """Dernière lecture réussie par compte (fournisseur, identité), un fichier par compte."""

    def __init__(self, directory: Path = SHARED_CACHE_DIR, clock: Callable[[], float] = time.time) -> None:
        self.directory = directory
        self.clock = clock

    def _path(self, provider: str, identity: str) -> Path:
        digest = hashlib.sha256(f"{provider}\0{identity}".encode()).hexdigest()[:32]
        return self.directory / f"{digest}.json"

    def get(self, provider: str, identity: str, max_age: float) -> Optional[dict]:
        try:
            record = json.loads(self._path(provider, identity).read_text(encoding="utf-8"))
            entry = record["entry"]
            if (entry.get("provider"), entry.get("identity")) != (provider, identity):
                return None
            measured = datetime.fromisoformat(entry["fetchedAt"].replace("Z", "+00:00"))
            if measured.tzinfo is None:
                return None
            age = self.clock() - measured.timestamp()
            return entry if 0 <= age <= max_age else None
        except Exception:  # noqa: BLE001 — cache absent ou illisible : lecture directe
            return None

    def put(self, entry: dict) -> None:
        try:
            import fcntl

            measured = datetime.fromisoformat(entry["fetchedAt"].replace("Z", "+00:00"))
            if measured.tzinfo is None or measured.timestamp() > self.clock():
                return
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            path = self._path(entry["provider"], entry["identity"])
            lock_fd = os.open(path.with_suffix(".lock"), os.O_WRONLY | os.O_CREAT, 0o600)
            with os.fdopen(lock_fd, "w") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                previous = self.get(entry["provider"], entry["identity"], float("inf"))
                if previous is not None:
                    previous_time = datetime.fromisoformat(previous["fetchedAt"].replace("Z", "+00:00"))
                    if previous_time >= measured:
                        return
                tmp = path.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump({"at": self.clock(), "entry": entry}, fh, ensure_ascii=False)
                os.replace(tmp, path)
        except Exception:  # noqa: BLE001 — cache en lecture seule : sans effet sur le relevé
            pass


def build_snapshot(credentials: Iterable[Credential],
                   fetch: Callable[[Credential], tuple[Any, Optional[str], Optional[str]]],
                   now: Optional[datetime] = None,
                   identify: Optional[Callable[[Credential], Optional[str]]] = None,
                   cache: Optional[AccountCache] = None) -> dict:
    """Instantané du contrat. `fetch(credential)` → (snapshot | None, erreur | None, identité de repli).

    Avec `identify` et `cache`, un compte lu récemment par un autre profil n'est pas relu, et un
    compte en erreur reprend sa dernière lecture réussie si elle reste récente."""
    accounts: list[dict] = []
    seen: dict[tuple[str, str], int] = {}
    for credential in credentials:
        known = None
        if identify is not None and cache is not None:
            try:
                known = identify(credential)
            except Exception:  # noqa: BLE001
                known = None
        entry = cache.get(credential.provider, known, SHARED_FRESH_SEC) if cache is not None and known else None
        if entry is None:
            started = now or datetime.now(timezone.utc)
            try:
                snapshot, error, identity = fetch(credential)
            except Exception as exc:  # noqa: BLE001 — un compte en échec n'empêche pas les autres
                snapshot, error, identity = None, type(exc).__name__, known
            entry = account_entry(credential.provider, snapshot, error, identity)
            measured = getattr(snapshot, "fetched_at", None)
            if isinstance(measured, datetime) and measured.tzinfo is not None:
                started = min(started.astimezone(timezone.utc), measured.astimezone(timezone.utc))
            entry["fetchedAt"] = iso(started)
            if cache is not None and entry["identity"]:
                if not entry["error"] and entry["windows"]:
                    cache.put(entry)
                else:
                    entry = cache.get(entry["provider"], entry["identity"], SHARED_FALLBACK_SEC) or entry
        if entry["identity"]:
            key = (entry["provider"], entry["identity"])
            if key in seen:
                previous = seen[key]
                if accounts[previous]["error"] and not entry["error"] and entry["windows"]:
                    accounts[previous] = entry
                continue
            seen[key] = len(accounts)
        accounts.append(entry)
    return {
        "version": SNAPSHOT_VERSION,
        "fetchedAt": iso(now or datetime.now(timezone.utc)),
        "accounts": accounts,
    }


# ---------------------------------------------------------------------------
# Lecture réelle par Hermes
# ---------------------------------------------------------------------------

class HermesUsage:
    """Accès aux API de Hermes. Lève `HermesTooOld` si la lecture seule n'existe pas."""

    def __init__(self) -> None:
        try:
            from agent.account_usage import fetch_account_usage  # type: ignore[import-not-found]
        except ImportError as exc:
            raise HermesTooOld("agent.account_usage.fetch_account_usage introuvable") from exc
        parameters = inspect.signature(fetch_account_usage).parameters
        if "read_only" not in parameters:
            raise HermesTooOld("fetch_account_usage sans mode read_only")
        self._fetch = fetch_account_usage
        self._supports = set(parameters)

    # -- identifiants du profil -------------------------------------------------

    def credentials(self, *, strict_pool: bool = False) -> list[Credential]:
        pooled: dict[str, list] = {}
        try:
            from hermes_cli.auth import read_credential_pool  # type: ignore[import-not-found]
            pooled = {str(slug).lower(): rows for slug, rows in (read_credential_pool() or {}).items() if rows}
        except Exception:  # noqa: BLE001 — pool illisible : identifiants ambiants seuls
            if strict_pool:
                raise
            pooled = {}
        if strict_pool and pooled.get("anthropic"):
            raise ValueError("Anthropic pool identities cannot be inventoried safely")
        configured = None
        try:
            from hermes_cli.runtime_provider import resolve_requested_provider  # type: ignore[import-not-found]
            configured = resolve_requested_provider(None)
        except Exception:  # noqa: BLE001
            if strict_pool:
                raise
            configured = None
        providers: list[str] = []
        for slug in (configured, *pooled, *AMBIENT_PROVIDERS):
            slug = str(slug or "").strip().lower()
            if slug and slug not in providers and self._has_usage(slug, strict=strict_pool):
                providers.append(slug)
        found: list[Credential] = []
        for slug in providers:
            credentials = [] if slug == "anthropic" else self._pool_credentials(slug, pooled.get(slug) or [], strict=strict_pool)
            if not credentials:
                token = self._ambient_token(slug, strict=strict_pool)
                if token:
                    credentials = [Credential(slug, token)]
            found.extend(credentials)
        return found

    @staticmethod
    def _has_usage(slug: str, *, strict: bool = False) -> bool:
        try:
            from agent.account_usage_cache import has_account_usage  # type: ignore[import-not-found]
            return bool(has_account_usage(slug))
        except Exception:  # noqa: BLE001
            if strict:
                raise
            return slug in ("openai-codex", "anthropic", "openrouter")

    @staticmethod
    def _pool_credentials(slug: str, rows: list, *, strict: bool = False) -> list[Credential]:
        """Une entrée par identifiant vivant du pool, lu sans `load_pool` (qui peut écrire)."""
        try:
            from agent.credential_pool import STATUS_DEAD, PooledCredential  # type: ignore[import-not-found]
        except Exception:  # noqa: BLE001
            if strict and rows:
                raise
            return []
        found: list[Credential] = []
        for row in rows:
            try:
                entry = PooledCredential.from_dict(slug, row)
                if entry.last_status == STATUS_DEAD:
                    continue
                token = str(entry.runtime_api_key or "").strip()
                if not token and str(entry.source or "").startswith("env:"):
                    from agent.credential_pool import get_env_prefer_dotenv  # type: ignore[import-not-found]
                    token = str(get_env_prefer_dotenv(entry.source.removeprefix("env:")) or "").strip()
                if token:
                    found.append(Credential(slug, token, entry.runtime_base_url or None))
                elif strict:
                    raise ValueError("active pool credential has no token")
            except Exception:  # noqa: BLE001 — une ligne illisible n'empêche pas les autres
                if strict:
                    raise
                continue
        return found

    @staticmethod
    def _ambient_token(slug: str, *, strict: bool = False) -> Optional[str]:
        """Jeton de la connexion unique du profil, lu sans résolveur qui rafraîchirait."""
        try:
            if slug == "openai-codex":
                from hermes_cli.auth import get_provider_auth_state  # type: ignore[import-not-found]
                state = get_provider_auth_state(slug) or {}
                token = (state.get("tokens") or {}).get("access_token")
            elif slug == "anthropic":
                from agent.allowance.anthropic import anthropic_usage_token  # type: ignore[import-not-found]
                token = anthropic_usage_token()
            elif slug == "openrouter":
                from hermes_cli.runtime_provider_backends import openrouter_usage_key  # type: ignore[import-not-found]
                token = openrouter_usage_key(None)
            else:
                from agent.credential_pool import get_env_prefer_dotenv  # type: ignore[import-not-found]
                from providers import get_provider_profile  # type: ignore[import-not-found]
                names = getattr(get_provider_profile(slug), "env_vars", ()) or ()
                token = next((value for name in names if (value := get_env_prefer_dotenv(name))), None)
        except Exception:  # noqa: BLE001
            if strict:
                raise
            return None
        return str(token).strip() if isinstance(token, str) and token.strip() else None

    # -- lecture ----------------------------------------------------------------

    @staticmethod
    def _identity(credential: Credential) -> Optional[str]:
        try:
            from agent.account_usage_cache import _token_identity  # type: ignore[import-not-found]
            return _token_identity(credential.provider, credential.api_key)
        except Exception:  # noqa: BLE001
            return None

    @staticmethod
    def _describe(exc: BaseException) -> str:
        try:
            from agent.account_usage import describe_fetch_error  # type: ignore[import-not-found]
            return describe_fetch_error(exc)
        except Exception:  # noqa: BLE001
            return type(exc).__name__

    def fetch(self, credential: Credential) -> tuple[Any, Optional[str], Optional[str]]:
        errors: list[BaseException] = []
        identity = self._identity(credential)
        kwargs: dict[str, Any] = {"base_url": credential.base_url, "api_key": credential.api_key, "read_only": True}
        if "on_error" in self._supports:
            kwargs["on_error"] = errors.append
        if identity and "identity_id" in self._supports:
            kwargs["identity_id"] = identity
        snapshot = self._fetch(credential.provider, **kwargs)
        error = self._describe(errors[0]) if snapshot is None and errors else None
        return snapshot, error, identity


def read_snapshot(api: Optional[HermesUsage] = None, cache: Optional[AccountCache] = None) -> dict:
    api = api or HermesUsage()
    identify = getattr(api, "_identity", None)
    return build_snapshot(api.credentials(), api.fetch, identify=identify,
                          cache=(cache or AccountCache()) if identify else None)


# ---------------------------------------------------------------------------
# Commande `hermes microvac quota --json`
# ---------------------------------------------------------------------------

def setup_cli(subparser) -> None:
    subs = subparser.add_subparsers(dest="microvac_command")
    quota = subs.add_parser("quota", help="Quota des abonnements du profil (lecture seule, ADR Microvac 0041)")
    quota.add_argument("--json", action="store_true", help="Instantané JSON du contrat Microvac (seul format)")
    quota.add_argument("--identities", action="store_true", help="Identités des identifiants actuels sans lecture du quota")
    subparser.set_defaults(func=handle_cli)


def handle_cli(args, api_factory: Callable[[], HermesUsage] = HermesUsage, out=None, err=None) -> int:
    out = out or sys.stdout
    err = err or sys.stderr
    if getattr(args, "microvac_command", None) != "quota":
        print("Usage : hermes microvac quota --json", file=err)
        return 2
    try:
        api = api_factory()
        if getattr(args, "identities", False):
            snapshot = {"version": 1, "accounts": [
                {"provider": credential.provider, "identity": api._identity(credential)}
                for credential in api.credentials(strict_pool=True)
            ]}
        else:
            snapshot = read_snapshot(api)
    except HermesTooOld as exc:
        print(f"microvac-guard : quota illisible, Hermes trop ancien ({exc}) ; mettre Hermes à jour.", file=err)
        return 3
    except Exception as exc:  # noqa: BLE001
        print(f"microvac-guard : quota illisible ({type(exc).__name__}).", file=err)
        return 1
    out.write(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n")
    out.flush()
    return 0


# ---------------------------------------------------------------------------
# Hooks de run
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class RunTarget:
    stderr: bool
    file: Optional[Path]


def _guard_modules():
    try:
        from . import pg_deadline, pg_guard
    except ImportError:  # chargement hors paquet (tests)
        import pg_deadline  # type: ignore[no-redef]
        import pg_guard  # type: ignore[no-redef]
    return pg_deadline, pg_guard


def run_target(session_id: str, environ: Optional[dict] = None) -> Optional[RunTarget]:
    """Où publier le relevé de `session_id`, ou None (hors run Paperclip, ou sous-agent)."""
    pg_deadline, pg_guard = _guard_modules()
    process_env = os.environ if environ is None else environ
    env = pg_guard.run_environ() if environ is None else dict(environ)
    home = pg_deadline._hermes_home()
    context, hops = pg_deadline.locate_run(home, session_id)
    if hops > 0:
        return None
    if context is None:
        if not pg_guard.paperclip_run(env):
            return None
        if session_id and pg_deadline._parent(home, session_id):
            return None
    if pg_guard.paperclip_run(process_env):
        return RunTarget(stderr=True, file=None)
    if not session_id or not SESSION_ID_SAFE.match(session_id):
        return None
    return RunTarget(stderr=False, file=home / RUN_CONTEXT_DIR / f"{session_id}{QUOTA_FILE_SUFFIX}")


def publish(phase: str, snapshot: dict, target: RunTarget, err=None) -> None:
    record = json.dumps({"phase": phase, "snapshot": snapshot}, ensure_ascii=False, separators=(",", ":"))
    if target.stderr:
        stream = err or sys.stderr
        stream.write(LINE_PREFIX + record + "\n")
        stream.flush()
        return
    if target.file is None:
        return
    target.file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(target.file, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a", encoding="utf-8") as fh:
        fh.write(record + "\n")


def record_phase(phase: str, session_id: str, *, wait: bool,
                 reader: Optional[Callable[[], dict]] = None,
                 deadline_sec: float = END_FETCH_DEADLINE_SEC) -> None:
    """Relève et publie une phase. Début : en tâche de fond ; fin : attente bornée."""
    try:
        target = run_target(session_id)
    except Exception:  # noqa: BLE001
        return
    if target is None:
        return

    def work() -> None:
        try:
            publish(phase, (reader or read_snapshot)(), target)
        except Exception:  # noqa: BLE001 — Hermes trop ancien, réseau, disque : jamais d'effet sur le run
            pass

    # Le thread reprend le contexte du tour : dans le gateway, le profil et ses secrets sont des
    # ContextVar (`hermes_scope`) qu'un thread nu perd ; il ne lirait alors que les identifiants
    # du processus gateway (OpenRouter seul en pratique), sans Anthropic ni Codex.
    context = contextvars.copy_context()
    thread = threading.Thread(target=context.run, args=(work,), name=f"microvac-quota-{phase}", daemon=True)
    thread.start()
    if wait:
        thread.join(deadline_sec)


def on_pre_llm_call(session_id: str = "", **_) -> None:
    record_phase("start", session_id or "", wait=False)
    return None


def on_session_end(session_id: str = "", **_) -> None:
    record_phase("end", session_id or "", wait=True)
