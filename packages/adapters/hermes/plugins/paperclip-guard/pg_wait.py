"""Refus de l'attente active dans un run Paperclip sans humain (MON-1609).

Deux runs de Takumi ont été tués à 1 h en surveillant eux-mêmes la CI ou une publication npm :
`gh run watch` en boucle de 600 s, `sleep 175; gh run view`, `for i in 1..6; sleep 45; npm view`.
La CI se surveille par moniteur script (`microvac issue monitor-pr`, kind `github_workflow_run`),
toute autre attente externe par `executionPolicy.monitor`, puis le run se termine : le serveur
réveille l'agent sur le résultat.

Refusé dans l'outil `terminal` : `gh run watch`, `gh pr checks --watch`, un `sleep` d'au moins
120 s, ou un `sleep` d'au moins 20 s dans une boucle `for`/`while`/`until`. Le texte cité (corps de
heredoc, chaîne entre guillemets hors script `sh -c`) est une donnée : `pc comment` ou `git commit -m`
peuvent citer ces commandes.
"""
from __future__ import annotations

import re

MOTIF = "ACTIVE_WAIT"
MAX_SLEEP_SEC = 120
MAX_LOOP_SLEEP_SEC = 20

WATCH_RE = re.compile(r"\bgh\s+(?:run\s+watch\b|pr\s+checks\b[^;&|\n]*--watch\b)")
SLEEP_RE = re.compile(r"\bsleep\s+(\d+(?:\.\d+)?)([smhd]?)(?![\w.])")
LOOP_RE = re.compile(r"\b(?:for|while|until)\b")
UNIT = {"": 1, "s": 1, "m": 60, "h": 3600, "d": 86400}
HEREDOC_RE = re.compile(r"<<-?[ \t]*(['\"]?)(\w+)\1([^\n]*\n).*?^[ \t]*\2[ \t]*$", re.S | re.M)
QUOTED_RE = re.compile(r"(-c\s*)?('[^']*'|\"(?:[^\"\\]|\\.)*\")")

MESSAGE = (
    "paperclip-guard : attente active refusée dans un run Paperclip ({what}). Le run est tué à 1 h "
    "et l'attente consomme ce budget. Pour une PR : `microvac issue monitor-pr <issue> --pr <url> "
    "--max-attempts <count+N>` ; pour un run GitHub Actions : moniteur `github_workflow_run` ; pour "
    "une autre condition externe (publication npm…) : `executionPolicy.monitor` `external_service` "
    "avec `nextCheckAt` futur. Puis pose l'état de l'issue et termine le run : le serveur te réveille "
    "sur le résultat."
)


def _longest_sleep(command: str) -> float:
    return max((float(n) * UNIT[u] for n, u in SLEEP_RE.findall(command)), default=0.0)


def _executed(command: str) -> str:
    """Retire le texte cité (corps de heredoc, chaînes entre guillemets) sauf un script `sh -c`."""
    command = HEREDOC_RE.sub(lambda m: "<<" + m.group(3), command)
    return QUOTED_RE.sub(lambda m: m.group(0) if m.group(1) else "''", command)


def check(tool_name: str, args: dict) -> tuple[str, str] | None:
    """Renvoie (texte journalisé, message de refus) si la commande attend activement."""
    if tool_name != "terminal":
        return None
    command = args.get("command")
    if not isinstance(command, str):
        return None
    code = _executed(command)
    if WATCH_RE.search(code):
        what = "surveillance de CI par gh --watch"
    else:
        longest = _longest_sleep(code)
        if longest >= MAX_SLEEP_SEC:
            what = f"sleep de {longest:.0f} s"
        elif longest >= MAX_LOOP_SLEEP_SEC and LOOP_RE.search(code):
            what = f"boucle d'attente avec sleep de {longest:.0f} s"
        else:
            return None
    return command, MESSAGE.format(what=what)
