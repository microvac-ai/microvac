"""Refus de l'attente active de CI ou de publication dans un run Paperclip (MON-1609)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

PLUGIN = Path(__file__).resolve().parents[2] / "plugins" / "paperclip-guard"
sys.path.insert(0, str(PLUGIN))

import pg_guard  # noqa: E402  # type: ignore[import-not-found]
import pg_wait  # noqa: E402  # type: ignore[import-not-found]

# Commandes relevées dans les runs tués de Takumi (aaa3f197, 1183eb50).
REFUSED = [
    "cd /w && gh run watch 48296558096 --interval 30 2>&1 | tail -40",
    "rtk gh run watch 48295822492 --interval 30",
    "sleep 175; echo done2\nenv -u GH_CONFIG_DIR gh run view 47792523164 --json status,conclusion 2>&1",
    'for i in 1 2 3 4 5 6; do\n  v=$(npm view @microvac/server dist-tags.beta)\n  sleep 45\ndone',
    "gh pr checks 12 --watch --fail-fast",
    "sleep 3m",
    "until curl -sf http://x; do sleep 30; done",
    "bash -c 'sleep 300'",
    'timeout 900 sh -c "while true; do npm view x; sleep 45; done"',
]
# Le texte cité (heredoc, chaîne entre guillemets) est une donnée, pas une commande.
MENTIONED = [
    "pc comment MON-1 <<'MD'\nLe run attendait la CI par `gh run watch`, puis `sleep 175`.\nMD",
    "cat > note.md <<EOF\nfor i in 1 2; do sleep 45; done\nEOF\nwc -l note.md",
    'git commit -m "fix: refuser gh run watch et sleep 300"',
    "pc comment MON-1 'boucle while + sleep 60 dans le journal'",
]
ALLOWED = [
    "gh run view 47792523164 --json status,conclusion",
    "gh pr checks 12",
    "sleep 5 && curl -s http://127.0.0.1:3100/api/health",
    "for f in a b; do echo $f; sleep 2; done",
    "python3 -c 'import time; time.sleep(1)'",
]


class WaitTest(unittest.TestCase):
    def test_refus_des_attentes_relevees(self):
        for command in REFUSED:
            with self.subTest(command=command):
                refusal = pg_wait.check("terminal", {"command": command})
                self.assertIsNotNone(refusal)
                self.assertIn("monitor-pr", refusal[1])

    def test_commandes_courtes_admises(self):
        for command in ALLOWED:
            with self.subTest(command=command):
                self.assertIsNone(pg_wait.check("terminal", {"command": command}))
        self.assertIsNone(pg_wait.check("read_file", {"path": "sleep 300"}))
        self.assertIsNone(pg_wait.check("terminal", {"command": None}))

    def test_texte_cite_admis(self):
        for command in MENTIONED:
            with self.subTest(command=command):
                self.assertIsNone(pg_wait.check("terminal", {"command": command}))

    def test_seulement_dans_un_run_sans_humain(self):
        args = {"command": "gh run watch 1"}
        blocked = pg_guard.evaluate("terminal", args, env={"PAPERCLIP_TASK_ID": "t", "HERMES_HOME": "/nonexistent"})
        self.assertEqual(blocked["action"], "block")
        self.assertIsNone(pg_guard.evaluate("terminal", args, env={}))


if __name__ == "__main__":
    unittest.main()
