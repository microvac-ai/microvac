"""Échéance douce d'un run Paperclip (MON-1558) : consigne de clôture avant le kill à 1 h."""
from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

PLUGIN = Path(__file__).resolve().parents[2] / "plugins" / "paperclip-guard"
sys.path.insert(0, str(PLUGIN))

import pg_deadline  # noqa: E402  # type: ignore[import-not-found]


class DeadlineTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        (self.home / pg_deadline.RUN_CONTEXT_DIR).mkdir()
        pg_deadline._sent.clear()

    def _context(self, session, started):
        path = self.home / pg_deadline.RUN_CONTEXT_DIR / f"{session}.env"
        path.write_text("export PAPERCLIP_RUN_ID=r\n")
        os.utime(path, (started, started))
        return path

    def test_hors_run_rien(self):
        self.assertIsNone(pg_deadline.run_context_file(self.home, "local-x", parents=lambda h, s: None))
        self.assertIsNone(pg_deadline.notice(None, now=10_000))

    def test_cession_unique_et_absente_sans_demande(self):
        ctx = self._context("local-yield", 1_000)
        self.assertIsNone(pg_deadline.notice(ctx, now=1_001, limit=3600))
        ctx.with_suffix(".yield.json").write_text('{"yieldRequestedAt":"2026-01-01T00:00:00Z","yieldDeadlineAt":"2026-01-01T00:10:00Z"}')
        message = pg_deadline.notice(ctx, now=1_002, limit=3600)
        self.assertIn("cession", message.lower())
        self.assertIn("2026-01-01T00:10:00Z", message)
        self.assertIn("push", message)
        self.assertIsNone(pg_deadline.notice(ctx, now=1_003, limit=3600))

    def test_paliers_45_puis_55_une_seule_fois_chacun(self):
        ctx = self._context("local-a", 1_000)
        self.assertIsNone(pg_deadline.notice(ctx, now=1_000 + 44 * 60, limit=3600))
        self.assertIn("45 min écoulées sur 60", pg_deadline.notice(ctx, now=1_000 + 45 * 60, limit=3600))
        self.assertIsNone(pg_deadline.notice(ctx, now=1_000 + 50 * 60, limit=3600))
        self.assertIn("arrêt imminent", pg_deadline.notice(ctx, now=1_000 + 55 * 60, limit=3600))
        self.assertIsNone(pg_deadline.notice(ctx, now=1_000 + 58 * 60, limit=3600))

    def test_reveil_tardif_donne_directement_le_palier_dur(self):
        ctx = self._context("local-a", 1_000)
        self.assertIn("arrêt imminent", pg_deadline.notice(ctx, now=1_000 + 57 * 60, limit=3600))
        self.assertIsNone(pg_deadline.notice(ctx, now=1_000 + 58 * 60, limit=3600))

    def test_runs_independants(self):
        a = self._context("local-a", 1_000)
        b = self._context("local-b", 1_000 + 30 * 60)
        self.assertIsNone(pg_deadline.notice(b, now=1_000 + 46 * 60, limit=3600))
        self.assertIsNotNone(pg_deadline.notice(a, now=1_000 + 46 * 60, limit=3600))

    def test_sous_agent_par_la_session_parente(self):
        self._context("local-top", 1_000)
        db = sqlite3.connect(self.home / "state.db")
        db.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT)")
        db.executemany("INSERT INTO sessions VALUES (?, ?)", [("local-top", None), ("sub-1", "local-top")])
        db.commit()
        db.close()
        self.assertEqual(pg_deadline.run_context_file(self.home, "sub-1").name, "local-top.env")
        self.assertIsNone(pg_deadline.run_context_file(self.home, "../x"))

    def _tree(self):
        self._context("local-top", 1_000)
        db = sqlite3.connect(self.home / "state.db")
        db.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT)")
        db.executemany("INSERT INTO sessions VALUES (?, ?)", [("local-top", None), ("sub-1", "local-top")])
        db.commit()
        db.close()

    def test_cutoff_sous_agent_a_45_min(self):
        self._tree()
        def cut(tool, sid, minutes, args=None):
            return pg_deadline.cutoff(tool, sid, args, home=self.home, now=1_000 + minutes * 60, limit=3600)

        self.assertIsNone(cut("terminal", "sub-1", 44))
        self.assertIn("résumé final", cut("terminal", "sub-1", 45))
        self.assertIn("résumé final", cut("read_file", "sub-1", 50))
        self.assertIsNone(cut("terminal", "local-top", 50))
        self.assertIsNone(cut("delegate_task", "local-top", 44, {"action": "spawn"}))
        self.assertIn("délégation refusée", cut("delegate_task", "local-top", 45, {"tasks": []}))
        self.assertIn("délégation refusée", cut("delegate_task", "local-top", 45, {"action": "continue"}))
        self.assertIsNone(cut("delegate_task", "local-top", 45, {"action": "stop"}))
        self.assertIsNone(cut("terminal", "inconnue", 59))

    def test_cutoff_des_la_demande_de_cession(self):
        self._tree()
        ctx = self.home / pg_deadline.RUN_CONTEXT_DIR / "local-top.env"
        ctx.with_suffix(".yield.json").write_text('{"yieldRequestedAt":"x","yieldDeadlineAt":"y"}')
        os.utime(ctx, (1_000, 1_000))
        self.assertIn("résumé final", pg_deadline.cutoff("terminal", "sub-1", home=self.home, now=1_060, limit=3600))

    def test_la_consigne_reste_au_parent(self):
        self._tree()
        orig = pg_deadline._hermes_home
        pg_deadline._hermes_home = lambda: self.home
        self.addCleanup(setattr, pg_deadline, "_hermes_home", orig)
        os.utime(self.home / pg_deadline.RUN_CONTEXT_DIR / "local-top.env", (0, 0))
        self.assertIsNone(pg_deadline.on_transform_tool_result(result="x", session_id="sub-1"))
        self.assertIn("[Échéance", pg_deadline.on_transform_tool_result(result="x", session_id="local-top"))

    def test_hook_ajoute_au_resultat_et_ne_casse_jamais(self):
        self._context("local-a", 0)
        orig = pg_deadline._hermes_home
        pg_deadline._hermes_home = lambda: self.home
        self.addCleanup(setattr, pg_deadline, "_hermes_home", orig)
        out = pg_deadline.on_transform_tool_result(result="sortie", session_id="local-a")
        self.assertTrue(out.startswith("sortie\n\n[Échéance"))
        self.assertIsNone(pg_deadline.on_transform_tool_result(result="encore", session_id="local-a"))
        self.assertIsNone(pg_deadline.on_transform_tool_result(result="x", session_id="inconnue"))
        self.assertIsNone(pg_deadline.on_transform_tool_result(result=None, session_id="local-a"))


if __name__ == "__main__":
    unittest.main()
