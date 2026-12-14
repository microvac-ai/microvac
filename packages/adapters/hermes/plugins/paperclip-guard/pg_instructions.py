"""Refus immédiat des écritures de fichiers d'instructions pendant un run Paperclip.

Hermes protège `AGENTS.md`, `CLAUDE.md`, `SOUL.md`, `.cursorrules` et les dossiers
`.hermes` de projet (`security.protected_instruction_files`) : chaque écriture par
`write_file` / `patch` demande une approbation humaine, même en `--yolo`. Un run Paperclip
est un tour `chat -q` porté par le gateway : la demande y part au gateway, le client
`-q` se détache aussitôt (« Input required; detached without cancelling », exit 3) et le
run échoue au lieu de recevoir un refus. L'agent, relancé, retente la même écriture.

Ce module refuse l'écriture avant la porte d'approbation, avec la voie à suivre. Il
réutilise le prédicat de Hermes (mêmes fichiers, même configuration) et retombe sur la
liste des noms protégés si ce prédicat n'est pas importable.
"""
from __future__ import annotations

import os

MOTIF = "PROTECTED_INSTRUCTION_WRITE"
FILE_WRITE_TOOLS = {"write_file": "path", "patch": "path"}
PROTECTED_BASENAMES = frozenset({"agents.md", "claude.md", "soul.md", ".cursorrules"})


def _hermes_reason(path: str, task_id: str) -> str | None:
    from tools.file_tools_write_guards import _protected_instruction_reason  # type: ignore[import-not-found]
    return _protected_instruction_reason(path, task_id or "default")


def _fallback_reason(path: str) -> str | None:
    base = os.path.basename(os.path.normpath(os.path.expanduser(path)))
    return base if base.casefold() in PROTECTED_BASENAMES else None


def protected_reason(path: str, task_id: str = "") -> str | None:
    try:
        return _hermes_reason(path, task_id)
    except Exception:  # noqa: BLE001 — Hermes absent (tests) ou interne modifié
        return _fallback_reason(path)


def _message(target: str) -> str:
    return (f"paperclip-guard : « {target} » est un fichier d'instructions d'agent protégé par Hermes. "
            "Son écriture exige une approbation humaine qu'un run Paperclip ne peut pas recevoir : "
            "elle est refusée ici. Ne la retente pas, ni par terminal ni par execute_code. Crée une "
            "sous-issue au board (Antoine) avec le diff exact (fichier, ancien → nouveau texte, "
            "pourquoi), bloque ton issue dessus et poursuis le reste du travail.")


def check(tool_name: str, args: dict, task_id: str = "") -> tuple[str, str] | None:
    """Renvoie (texte journalisé, message de refus) si l'appel écrit un fichier protégé."""
    key = FILE_WRITE_TOOLS.get(tool_name)
    if key is None:
        return None
    raw = args.get(key)
    if not isinstance(raw, str) or not raw.strip():
        return None
    target = protected_reason(raw, task_id)
    if target is None:
        return None
    return f"{tool_name} {raw}", _message(target)
