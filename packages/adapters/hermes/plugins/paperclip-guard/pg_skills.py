"""Garde des skills partagés pendant un run Paperclip.

Un agent consigne ses leçons dans les skills de **son** profil. Les skills
partagés sont des liens symboliques posés dans `$HERMES_HOME/skills` vers une
source commune (`company-os/skills`, `~/.hermes/skills` du profil default,
skills vendor de Paperclip) : les modifier en place changerait toute la flotte
sans PR ni revue. La modification passe par une sous-issue à Rei — Agent Ops,
qui la porte par PR (ADR 0017).

Refusé pendant un run Paperclip, sauf `PAPERCLIP_OPERATOR_OVERRIDE` :
- `skill_manage` autre que `create` sur un skill atteint par un lien ;
- `write_file` / `patch` dont la cible réelle est sous un skill partagé.
"""
from __future__ import annotations

import os
from pathlib import Path

MOTIF = "SHARED_SKILL_WRITE"
FILE_WRITE_TOOLS = {"write_file": "path", "patch": "path"}


def skills_root(env: dict) -> Path:
    return Path(env.get("HERMES_HOME") or Path.home() / ".hermes") / "skills"


def _skill_dirs(root: Path):
    """(chemin vu par le profil, est-ce un lien) pour chaque dossier de skill ou lien de dossier."""
    stack = [root]
    while stack:
        current = stack.pop()
        try:
            entries = sorted(current.iterdir())
        except OSError:
            continue
        for entry in entries:
            if entry.name.startswith(".") or not entry.is_dir():
                continue
            if entry.is_symlink():
                yield entry, True
            elif (entry / "SKILL.md").is_file():
                yield entry, False
            else:
                stack.append(entry)  # dossier de catégorie


def shared_targets(root: Path) -> list[Path]:
    """Cibles réelles des skills partagés (liens) visibles dans le profil."""
    targets = []
    for path, linked in _skill_dirs(root):
        if linked:
            try:
                targets.append(path.resolve(strict=True))
            except OSError:
                continue
    return targets


def find_shared_skill(root: Path, name: str) -> Path | None:
    """Lien du skill `name` (forme nue ou `categorie/nom`) s'il est partagé, sinon None."""
    base = str(name or "").replace("\\", "/").strip("/").rsplit("/", 1)[-1]
    if not base:
        return None
    for path, linked in _skill_dirs(root):
        if path.name == base:
            return path if linked else None
    return None


def _operations(args: dict) -> list[dict]:
    ops = args.get("operations")
    if isinstance(ops, list):
        default = args.get("name")
        return [op | ({"name": default} if default and not op.get("name") else {})
                for op in ops if isinstance(op, dict)]
    return [args]


def _message(name: str, target: Path) -> str:
    return (f"paperclip-guard : le skill « {name} » est partagé (lien vers {target}) ; le modifier ici "
            "changerait toute la flotte sans revue. Consigne ta leçon dans un skill de ton profil "
            "(`skill_manage` create, nom distinct), ou crée une sous-issue à Rei — Agent Ops avec la "
            "modification proposée (fichier, ancien → nouveau texte, pourquoi) : Rei la porte par PR.")


def check(tool_name: str, args: dict, env: dict) -> tuple[str, str] | None:
    """Renvoie (texte journalisé, message de refus) si l'appel vise un skill partagé."""
    if env.get("PAPERCLIP_OPERATOR_OVERRIDE", "").strip():
        return None
    root = skills_root(env)
    if tool_name == "skill_manage":
        for op in _operations(args):
            if str(op.get("action") or "").strip() in ("", "create"):
                continue
            link = find_shared_skill(root, str(op.get("name") or ""))
            if link is not None:
                return f"skill_manage {op.get('action')} {op.get('name')}", _message(link.name, link.resolve())
        return None
    key = FILE_WRITE_TOOLS.get(tool_name)
    if key is None:
        return None
    raw = args.get(key)
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        target = Path(os.path.expanduser(raw)).resolve()
    except (OSError, RuntimeError):
        return None
    for shared in shared_targets(root):
        if target == shared or target.is_relative_to(shared):
            return f"{tool_name} {raw}", _message(shared.name, shared)
    return None
