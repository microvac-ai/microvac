"""Échéance douce d'un run Paperclip (MON-1558).

Un run qui atteint `timeoutSec` (1 h) est tué : exit 143, travail non commité, worktree en plan,
et l'agent reste occupé une heure pendant que sa file s'allonge (MON-1553, 11/12). Ce module
prévient l'agent avant : passé 45 min puis 55 min de run, le prochain résultat d'outil porte une
consigne de clôture (committer, pousser, faire le point sur l'issue, poser la suite).

Le hook tourne dans le processus du gateway, où `PAPERCLIP_*` n'existe pas (MON-1529). Le run
se reconnaît à son fichier de contexte par session, écrit par `tools/paperclip-run-slot.py`
quand Hermes annonce la session : `$HERMES_HOME/paperclip-runs/<session>.env` (sous-agents :
via `sessions.parent_session_id`). Son mtime donne le début du run ; il disparaît en fin de run.
Passif hors run Paperclip. Chaque palier n'est ajouté qu'une fois par run, et seulement à la
session racine : un sous-agent synchrone ne rendrait la main qu'à sa fin. Passé 45 min (ou dès
une demande de cession), `cutoff` refuse donc tout outil d'un sous-agent, qui doit rendre son
résumé, et toute nouvelle délégation du parent (MON-1609). Une demande
persistée de cession d'un secondaire est relayée dans `<session>.yield.json` et ajoutée
une fois au prochain résultat d'outil ; son échéance est celle du serveur.
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from pathlib import Path

RUN_CONTEXT_DIR = "paperclip-runs"
DEFAULT_TIMEOUT_SEC = 3600
PARENT_HOPS = 8

SOFT = (
    "\n\n[Échéance du run Paperclip — {minutes} min écoulées sur {limit}] Le run sera tué à {limit} min "
    "et tout travail non commité sera perdu. Termine la tranche en cours, puis : commite et pousse, "
    "commente l'issue (fait / reste à faire / prochaine étape), et pose une suite réelle "
    "(sous-issues pour le reste, ou commit poussé + monitor). Ne lance plus de nouvelle délégation."
)
HARD = (
    "\n\n[Échéance du run Paperclip — {minutes} min sur {limit}, arrêt imminent] Arrête le travail "
    "maintenant : commit WIP + push, commentaire de point d'étape sur l'issue, suite posée. Rien d'autre."
)
CHILD_CUTOFF = (
    "paperclip-guard : échéance du run Paperclip parent atteinte (kill à 1 h). Sous-agent : n'appelle "
    "plus aucun outil. Rends maintenant ton résumé final : fait, fichiers modifiés (non commités), "
    "tests passés ou non, reste à faire. Le parent doit pouvoir committer, pousser et poser la suite."
)
PARENT_CUTOFF = (
    "paperclip-guard : délégation refusée, le run Paperclip atteint son échéance (kill à 1 h) et un "
    "sous-agent te bloquerait jusqu'au kill. Commite et pousse, fais le point sur l'issue et pose la "
    "suite (sous-issues pour le reste)."
)

_sent: dict[str, set[str]] = {}


def _hermes_home() -> Path:
    try:
        from hermes_constants import get_hermes_home  # type: ignore[import-not-found]
        return Path(get_hermes_home())
    except Exception:  # noqa: BLE001 — Hermes absent (tests)
        return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")


def _parent(home: Path, session_id: str) -> str | None:
    db = home / "state.db"
    if not db.is_file():
        return None
    try:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=1.0)
        try:
            row = conn.execute("SELECT parent_session_id FROM sessions WHERE id = ?", (session_id,)).fetchone()
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    return row[0] if row and row[0] else None


def locate_run(home: Path, session_id: str, parents=_parent) -> tuple[Path | None, int]:
    """(fichier de contexte du run, nombre de sauts de parenté : 0 = session racine du run)."""
    directory = home / RUN_CONTEXT_DIR
    if not session_id or not directory.is_dir():
        return None, 0
    sid, hops = session_id, 0
    while sid and "/" not in sid and hops <= PARENT_HOPS:
        candidate = directory / f"{sid}.env"
        if candidate.is_file():
            return candidate, hops
        sid, hops = parents(home, sid), hops + 1
    return None, 0


def run_context_file(home: Path, session_id: str, parents=_parent) -> Path | None:
    return locate_run(home, session_id, parents)[0]


def _timeout_sec() -> int:
    try:
        return int(os.environ.get("PAPERCLIP_GUARD_RUN_TIMEOUT_SEC") or DEFAULT_TIMEOUT_SEC)
    except ValueError:
        return DEFAULT_TIMEOUT_SEC


def notice(context: Path | None, now: float | None = None, limit: int | None = None) -> str | None:
    """Consigne à ajouter au résultat d'outil, ou None (hors run, trop tôt, déjà dite)."""
    if context is None:
        return None
    try:
        started = context.stat().st_mtime
    except OSError:
        return None
    now = time.time() if now is None else now
    limit = _timeout_sec() if limit is None else limit
    elapsed = now - started
    sent = _sent.setdefault(str(context), set())
    if "yield" not in sent:
        try:
            request = json.loads(context.with_suffix(".yield.json").read_text())
            deadline = request.get("yieldDeadlineAt")
            if request.get("yieldRequestedAt") and isinstance(deadline, str) and deadline:
                sent.add("yield")
                return ("\n\n[Consigne de cession du run secondaire] Une place primaire est attendue. "
                        f"Arrêt forcé à {deadline} (échéance de 10 min depuis la demande). "
                        "Arrête le travail : commit WIP, push, point d'étape sur l'issue et suite réelle posée.")
        except (OSError, ValueError, AttributeError):
            pass
    for level, at, template in (("hard", limit - 5 * 60, HARD), ("soft", limit - 15 * 60, SOFT)):
        if elapsed >= at:
            if level in sent:
                return None
            sent.update({"soft", "hard"} if level == "hard" else {"soft"})
            return template.format(minutes=int(elapsed // 60), limit=limit // 60)
    return None


def _yield_requested(context: Path) -> bool:
    try:
        return bool(json.loads(context.with_suffix(".yield.json").read_text()).get("yieldRequestedAt"))
    except (OSError, ValueError, AttributeError):
        return False


def cutoff(tool_name: str, session_id: str, args=None, home: Path | None = None,
           now: float | None = None, limit: int | None = None, parents=_parent) -> str | None:
    """Refus d'un appel d'outil passé l'échéance douce (MON-1609), ou None.

    Un sous-agent synchrone ne rend la main qu'à la fin de sa tâche : le parent ne lit aucun
    résultat d'outil, donc aucune consigne, et le kill à 1 h tombe pendant l'attente (MON-1553,
    MON-1609). Passé `limit - 15 min` (ou dès une demande de cession), tout outil d'un sous-agent
    est refusé pour qu'il rende son résumé, et le parent ne lance ni ne relance de délégation.
    """
    context, hops = locate_run(home or _hermes_home(), session_id, parents)
    if context is None:
        return None
    try:
        started = context.stat().st_mtime
    except OSError:
        return None
    now = time.time() if now is None else now
    limit = _timeout_sec() if limit is None else limit
    if now - started < limit - 15 * 60 and not _yield_requested(context):
        return None
    if hops:
        return CHILD_CUTOFF
    action = (args or {}).get("action") if isinstance(args, dict) else None
    if tool_name == "delegate_task" and action in (None, "", "spawn", "continue"):
        return PARENT_CUTOFF
    return None


def on_transform_tool_result(result=None, session_id: str = "", **_):
    if not isinstance(result, str):
        return None
    try:
        context, hops = locate_run(_hermes_home(), session_id)
        # Un sous-agent ne consomme pas la consigne du run : elle revient au parent, lui est coupé.
        text = None if hops else notice(context)
    except Exception:  # noqa: BLE001 — un bug du hook ne doit jamais casser une session
        return None
    return None if text is None else result + text
