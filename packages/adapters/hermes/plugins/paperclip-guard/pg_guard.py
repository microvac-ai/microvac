"""Hook `pre_tool_call` : garde des skills partagés pendant un run Paperclip.

ADR 0012, amendée par l'ADR 0021 : les gardes de statut et d'interaction sont retirées.
Les cartes pour Antoine passent par l'API native de Paperclip
(`POST /api/issues/{id}/interactions`) ; leur forme est portée par les instructions
des agents, sans refus automatique.

Refus : écriture d'un skill partagé (lien dans `$HERMES_HOME/skills`) dans un run
Paperclip, voir `pg_skills` ; dans tout run sans humain pour répondre (`headless_run`),
écriture d'un fichier d'instructions protégé par Hermes (`pg_instructions`) et attente
active de CI ou de publication (`pg_wait`) ; dans un run Paperclip, vidage de plus de 200
lignes d'un fichier par le terminal (`pg_dump`) ; passé l'échéance douce, nouvelle délégation
et outils des sous-agents (`pg_deadline.cutoff`).
Refus journalisés dans `$HERMES_HOME/logs/paperclip-guard.jsonl`.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

try:
    from . import pg_deadline, pg_dump, pg_instructions, pg_skills, pg_wait
except ImportError:  # chargement hors paquet (tests)
    import pg_deadline  # type: ignore[no-redef]
    import pg_dump  # type: ignore[no-redef]
    import pg_instructions  # type: ignore[no-redef]
    import pg_skills  # type: ignore[no-redef]
    import pg_wait  # type: ignore[no-redef]

SECRET_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]+|((?:api[_-]?key|token|secret|password)\s*[=:]\s*)\S+", re.I)


def run_environ() -> dict[str, str]:
    """Environnement du run vu par le plugin.

    Hermes (gateway / session gérée) ne met pas le contexte Paperclip dans
    `os.environ` du processus agent : il le lie au tour courant
    (`agent.paperclip_context`, ContextVar) et ne l'injecte que dans les
    processus enfants (`terminal`, `execute_code`). Le contexte lié prime ;
    `os.environ` reste la source hors gateway (CLI classique, tests).
    """
    env = dict(os.environ)
    try:
        from agent.paperclip_context import child_environ  # type: ignore[import-not-found]
        bound = child_environ({})
    except Exception:  # noqa: BLE001 — Hermes sans contexte lié : os.environ seul
        bound = {}
    if bound:
        # Réglages locaux (dérogation opérateur, gardien smart) : jamais fournis par le run.
        local = {k: v for k, v in env.items()
                 if k == "PAPERCLIP_OPERATOR_OVERRIDE" or k.startswith("PAPERCLIP_GUARD_")}
        env = {k: v for k, v in env.items() if not k.startswith("PAPERCLIP_")} | bound | local
    return env


def _redact(text: str, env: dict) -> str:
    key = env.get("PAPERCLIP_API_KEY") or ""
    if key:
        text = text.replace(key, "***")
    return SECRET_RE.sub(lambda m: (m.group(1) or m.group(2) or "") + "***", text)


def log_refusal(code: str, command: str, env: dict) -> None:
    home = Path(env.get("HERMES_HOME") or Path.home() / ".hermes")
    path = home / "logs" / "paperclip-guard.jsonl"
    entry = {"ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "task": env.get("PAPERCLIP_TASK_ID"), "run": env.get("PAPERCLIP_RUN_ID"),
             "motif": code, "commande": _redact(command, env)[:300]}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass


def _no_human_can_answer() -> bool:
    """Le tour courant n'a personne pour répondre à une approbation (prédicat de Hermes).

    Vrai pour un run Paperclip : l'adaptateur lance `hermes chat -q`, que le gateway admet
    comme tour fini (`finite`). Ce contexte est lié au tour dans le processus du gateway ;
    `PAPERCLIP_TASK_ID`, lui, n'atteint que les sous-processus des outils (MON-1529).
    """
    try:
        from approval.context import _no_user_can_answer  # type: ignore[import-not-found]
        return bool(_no_user_can_answer())
    except Exception:  # noqa: BLE001 — Hermes absent (tests) : seul l'environnement décide
        return False


def paperclip_run(env: dict) -> bool:
    return any((env.get(key) or "").strip() for key in ("PAPERCLIP_TASK_ID", "PAPERCLIP_RUN_ID"))


def headless_run(env: dict) -> bool:
    return bool((env.get("PAPERCLIP_TASK_ID") or "").strip()) or _no_human_can_answer()


def evaluate(tool_name: str, args, env: dict | None = None, task_id: str = ""):
    """Renvoie None (laisser passer) ou {"action": "block", "message": ...}."""
    env = run_environ() if env is None else env
    if not isinstance(args, dict):
        return None
    checks = []
    if (env.get("PAPERCLIP_TASK_ID") or "").strip():
        checks.append((pg_skills.MOTIF, pg_skills.check(tool_name, args, env)))
    if paperclip_run(env):
        checks.append((pg_dump.MOTIF, pg_dump.check(tool_name, args, task_id, env)))
    if headless_run(env):
        checks.append((pg_instructions.MOTIF, pg_instructions.check(tool_name, args, task_id)))
        checks.append((pg_wait.MOTIF, pg_wait.check(tool_name, args)))
    for motif, refusal in checks:
        if refusal:
            log_refusal(motif, refusal[0], env)
            return {"action": "block", "message": refusal[1]}
    return None


def on_pre_tool_call(tool_name: str = "", args=None, task_id: str = "", session_id: str = "", **_):
    try:
        blocked = evaluate(tool_name, args, task_id=task_id)
        if blocked is None:
            message = pg_deadline.cutoff(tool_name, session_id, args)
            blocked = None if message is None else {"action": "block", "message": message}
    except Exception:  # noqa: BLE001 — un bug du hook ne doit jamais casser une session
        blocked = None
    if blocked is not None:
        return blocked
    try:
        try:
            from . import pg_smart
        except ImportError:  # chargement hors paquet (tests)
            import pg_smart  # type: ignore[no-redef]
        return pg_smart.evaluate(tool_name, args)
    except Exception:  # noqa: BLE001
        return None
