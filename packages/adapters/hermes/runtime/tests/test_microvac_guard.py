"""Tests du plugin Hermes `microvac-guard` réduit à la garde des skills partagés (ADR 0021).

L'outil `paperclip_ask` et les blocages Paperclip du hook (interactions directes, statuts,
plafond de runs, réassignation) sont retirés : ces tests vérifient qu'ils ne reviennent pas
et que seule l'écriture d'un skill partagé reste refusée pendant un run Paperclip.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLUGIN = ROOT / "plugins" / "microvac-guard"
sys.path.insert(0, str(PLUGIN))

import pg_guard  # noqa: E402  # type: ignore[import-not-found]

ISSUE = "29501681-1299-4a34-a4fc-808ffbc7d6c4"


def env_for(home: str, **extra) -> dict[str, str]:
    env = {"PAPERCLIP_TASK_ID": ISSUE, "PAPERCLIP_RUN_ID": "run-1",
           "PAPERCLIP_AGENT_ID": "11111111-1111-4111-8111-111111111111",
           "PAPERCLIP_COMPANY_ID": "5926fff8-eaaa-4f53-99b0-dcc7323e0aa7",
           "PAPERCLIP_API_URL": "http://127.0.0.1:3100",
           "PAPERCLIP_API_KEY": "cle-de-test-ne-doit-jamais-sortir", "HERMES_HOME": home}
    env.update(extra)
    return env


def load_plugin():
    spec = importlib.util.spec_from_file_location("microvac_guard_pkg", PLUGIN / "__init__.py",
                                                  submodule_search_locations=[str(PLUGIN)])
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["microvac_guard_pkg"] = module
    spec.loader.exec_module(module)
    return module


class GuardBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.env = env_for(self.tmp.name)

    def assertBlocked(self, result, fragment):
        self.assertIsNotNone(result, "écriture attendue bloquée")
        self.assertEqual(result["action"], "block")
        self.assertIn(fragment, result["message"])

    def log_entries(self):
        path = Path(self.tmp.name) / "logs" / "microvac-guard.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


class PluginRegistrationTest(unittest.TestCase):
    def test_register_declare_seulement_le_hook(self):
        seen: dict = {}

        class Ctx:
            def register_tool(self, **kw):
                seen.setdefault("tools", []).append(kw["name"])

            def register_hook(self, name, fn):
                seen.setdefault("hooks", {})[name] = fn

        load_plugin().register(Ctx())
        self.assertNotIn("tools", seen, "aucun outil : paperclip_ask est retiré (ADR 0021)")
        # pre_llm_call / on_session_end : relevé du quota (ADR Microvac 0041), passifs hors run.
        self.assertEqual(set(seen["hooks"]), {"pre_tool_call", "transform_tool_result", "pre_llm_call", "on_session_end"})
        os.environ.pop("PAPERCLIP_TASK_ID", None)
        self.assertIsNone(seen["hooks"]["pre_tool_call"](tool_name="terminal", args={"command": "ls"}))

    def test_manifeste_sans_outil(self):
        manifest = (PLUGIN / "plugin.yaml").read_text(encoding="utf-8")
        self.assertIn("name: microvac-guard", manifest)
        self.assertNotIn("provides_tools", manifest)
        self.assertNotIn("paperclip_ask", manifest)
        self.assertEqual(sorted(p.name for p in PLUGIN.glob("*.py")), ["__init__.py", "mg_quota.py", "pg_deadline.py", "pg_dump.py", "pg_guard.py", "pg_instructions.py", "pg_skills.py", "pg_smart.py", "pg_wait.py"])


class NativeInteractionsAllowedTest(GuardBase):
    """Les écritures Paperclip natives ne sont plus interceptées (ADR 0021)."""

    def test_ecritures_paperclip_natives_passent(self):
        base = "http://127.0.0.1:3100/api/issues/" + ISSUE
        commands = (
            f"curl -s -X POST {base}/interactions -H 'Content-Type: application/json' "
            "-d '{\"kind\":\"ask_user_questions\",\"payload\":{}}'",
            f"curl -s -X POST {base}/interactions -d '{{\"kind\":\"request_confirmation\"}}'",
            f"curl -s -X PATCH {base} -d '{{\"status\":\"in_review\"}}'",
            f"curl -s -X PATCH {base} -d '{{\"status\":\"done\"}}'",
            f"curl -s -X PATCH {base} -d '{{\"assigneeAgentId\":\"22222222-2222-4222-8222-222222222222\"}}'",
            f"curl -s -X POST http://127.0.0.1:3100/api/companies/x/issues -d '{{\"parentId\":\"{ISSUE}\"}}'",
        )
        for cmd in commands:
            self.assertIsNone(pg_guard.evaluate("terminal", {"command": cmd}, env=self.env), cmd)
        self.assertEqual(self.log_entries(), [])

    def test_hors_run_passif(self):
        env = {k: v for k, v in self.env.items() if k != "PAPERCLIP_TASK_ID"}
        self.assertIsNone(pg_guard.evaluate("skill_manage", {"action": "patch", "name": "x"}, env=env))

    def test_hook_tolere_les_arguments_invalides(self):
        self.assertIsNone(pg_guard.evaluate("terminal", None, env=self.env))
        self.assertIsNone(pg_guard.on_pre_tool_call("terminal", None))


class BoundRunContextTest(unittest.TestCase):
    """Hermes gateway : contexte Paperclip lié au tour, absent de os.environ."""

    def setUp(self):
        self.bound: dict[str, str] = {}
        agent = types.ModuleType("agent")
        module = types.ModuleType("agent.paperclip_context")
        module.child_environ = lambda base=None: dict(base or {}) | self.bound  # type: ignore[attr-defined]
        agent.paperclip_context = module  # type: ignore[attr-defined]
        self.saved = {k: sys.modules.get(k) for k in ("agent", "agent.paperclip_context")}
        sys.modules["agent"] = agent
        sys.modules["agent.paperclip_context"] = module
        self.saved_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("PAPERCLIP_")}

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v
        for k in [k for k in os.environ if k.startswith("PAPERCLIP_")]:
            del os.environ[k]
        os.environ.update(self.saved_env)

    def test_bound_context_wins_over_process_env(self):
        os.environ["PAPERCLIP_TASK_ID"] = "stale"
        os.environ["PAPERCLIP_OPERATOR_OVERRIDE"] = "1"
        self.bound = {"PAPERCLIP_TASK_ID": "task-1", "PAPERCLIP_RUN_ID": "run-1"}
        env = pg_guard.run_environ()
        self.assertEqual((env["PAPERCLIP_TASK_ID"], env["PAPERCLIP_RUN_ID"]), ("task-1", "run-1"))
        self.assertEqual(env["PAPERCLIP_OPERATOR_OVERRIDE"], "1")

    def test_reglages_du_gardien_survivent_au_contexte_lie(self):
        os.environ["PAPERCLIP_GUARD_SMART_AUDIT"] = "1"
        os.environ["PAPERCLIP_RUN_ID"] = "stale"
        self.bound = {"PAPERCLIP_TASK_ID": "task-1"}
        env = pg_guard.run_environ()
        self.assertEqual(env["PAPERCLIP_GUARD_SMART_AUDIT"], "1")
        self.assertNotIn("PAPERCLIP_RUN_ID", env)

    def test_without_binding_process_env_is_used(self):
        os.environ["PAPERCLIP_TASK_ID"] = "task-env"
        self.assertEqual(pg_guard.run_environ()["PAPERCLIP_TASK_ID"], "task-env")


class SharedSkillGuardTest(GuardBase):
    """Un agent écrit dans les skills de son profil, jamais dans un skill partagé (lien)."""

    def setUp(self):
        super().setUp()
        home = Path(self.tmp.name)
        self.skills = home / "skills"
        (self.skills / "mon-skill").mkdir(parents=True)
        (self.skills / "mon-skill" / "SKILL.md").write_text("---\nname: mon-skill\n---\n")
        (self.skills / "devops" / "skill-categorie").mkdir(parents=True)
        (self.skills / "devops" / "skill-categorie" / "SKILL.md").write_text("x")
        self.source = home / "company-os" / "skills" / "commun"
        self.source.mkdir(parents=True)
        (self.source / "SKILL.md").write_text("---\nname: commun\n---\n")
        (self.skills / "commun").symlink_to(self.source, target_is_directory=True)

    def manage(self, env=None, **args):
        return pg_guard.evaluate("skill_manage", args, env=env or self.env)

    def test_skill_partage_garde_dans_toute_company(self):
        env = dict(self.env, PAPERCLIP_COMPANY_ID="13413378-bb27-424e-8bf1-0fee32d7602a")
        result = self.manage(env=env, action="patch", name="commun", old_string="a", new_string="b")
        self.assertBlocked(result, str(self.source))

    def test_patch_dun_skill_partage_bloque_et_journalise_sans_secret(self):
        result = self.manage(action="patch", name="commun", old_string="a", new_string="b")
        self.assertBlocked(result, "Rei — Agent Ops")
        self.assertIn(str(self.source), result["message"])
        entry = self.log_entries()[-1]
        self.assertEqual(entry["motif"], "SHARED_SKILL_WRITE")
        self.assertEqual(entry["task"], ISSUE)
        self.assertNotIn("cle-de-test", json.dumps(entry))

    def test_lot_operations_avec_un_skill_partage_bloque(self):
        ops = [{"action": "patch", "name": "mon-skill", "old_string": "a", "new_string": "b"},
               {"action": "write_file", "name": "commun", "file_path": "references/x.md", "file_content": "y"}]
        self.assertBlocked(self.manage(operations=ops), "partagé")

    def test_skills_du_profil_et_creation_passent(self):
        self.assertIsNone(self.manage(action="patch", name="mon-skill", old_string="a", new_string="b"))
        self.assertIsNone(self.manage(action="patch", name="devops/skill-categorie", content="z"))
        self.assertIsNone(self.manage(operations=[{"action": "create", "name": "commun-local", "content": "c"}]))
        self.assertIsNone(self.manage(action="create", name="nouveau", content="c"))

    def test_ecriture_fichier_vers_un_skill_partage_bloquee(self):
        for path in (self.skills / "commun" / "SKILL.md", self.source / "references" / "x.md"):
            result = pg_guard.evaluate("patch", {"path": str(path), "old_string": "a", "new_string": "b"},
                                       env=self.env)
            self.assertBlocked(result, "partagé")
        self.assertIsNone(pg_guard.evaluate("write_file", {"path": str(self.skills / "mon-skill" / "SKILL.md"),
                                                           "content": "ok"}, env=self.env))

    def test_hors_run_ou_override_operateur_passent(self):
        hors_run = {k: v for k, v in self.env.items() if k != "PAPERCLIP_TASK_ID"}
        args = {"action": "patch", "name": "commun", "content": "z"}
        self.assertIsNone(pg_guard.evaluate("skill_manage", args, env=hors_run))
        override = self.env | {"PAPERCLIP_OPERATOR_OVERRIDE": "1"}
        self.assertIsNone(pg_guard.evaluate("skill_manage", args, env=override))


class ProtectedInstructionGuardTest(GuardBase):
    """MON-1529 : en run Paperclip, l'écriture d'un fichier d'instructions est refusée avant la
    porte d'approbation de Hermes, qui ferait détacher le client `-q` (exit 3)."""

    def test_fichiers_proteges_refuses_et_journalises(self):
        for name in ("AGENTS.md", "claude.md", "SOUL.md", ".cursorrules"):
            path = str(Path(self.tmp.name) / "depot" / name)
            for tool, args in (("write_file", {"path": path, "content": "x"}),
                               ("patch", {"path": path, "old_string": "a", "new_string": "b"})):
                self.assertBlocked(pg_guard.evaluate(tool, args, env=self.env), "sous-issue au board")
        motifs = {entry["motif"] for entry in self.log_entries()}
        self.assertEqual(motifs, {"PROTECTED_INSTRUCTION_WRITE"})

    def test_autres_fichiers_et_hors_run_passent(self):
        path = str(Path(self.tmp.name) / "depot" / "AGENTS.md")
        self.assertIsNone(pg_guard.evaluate("write_file", {"path": path.replace("AGENTS", "README"),
                                                           "content": "x"}, env=self.env))
        self.assertIsNone(pg_guard.evaluate("read_file", {"path": path}, env=self.env))
        hors_run = {k: v for k, v in self.env.items() if k != "PAPERCLIP_TASK_ID"}
        self.assertIsNone(pg_guard.evaluate("write_file", {"path": path, "content": "x"}, env=hors_run))

    def test_tour_fini_sans_variable_paperclip_refuse(self):
        """Sous le gateway, PAPERCLIP_TASK_ID n'est pas visible : le prédicat « personne pour
        répondre » de Hermes décide (cas réel des runs Haruki du 10/12)."""
        path = str(Path(self.tmp.name) / "AGENTS.md")
        hors_run = {k: v for k, v in self.env.items() if k != "PAPERCLIP_TASK_ID"}
        original = pg_guard._no_human_can_answer
        self.addCleanup(setattr, pg_guard, "_no_human_can_answer", original)
        pg_guard._no_human_can_answer = lambda: True
        self.assertBlocked(pg_guard.evaluate("patch", {"path": path, "old_string": "a", "new_string": "b"},
                                             env=hors_run), "Ne la retente pas")

    def test_predicat_hermes_prioritaire(self):
        """Le prédicat de Hermes (config `security.*`) décide quand il est importable."""
        import pg_instructions  # type: ignore[import-not-found]
        original = pg_instructions._hermes_reason
        self.addCleanup(setattr, pg_instructions, "_hermes_reason", original)
        pg_instructions._hermes_reason = lambda path, task_id: None
        path = str(Path(self.tmp.name) / "AGENTS.md")
        self.assertIsNone(pg_guard.evaluate("write_file", {"path": path, "content": "x"}, env=self.env))
        pg_instructions._hermes_reason = lambda path, task_id: "config.yaml"
        self.assertBlocked(pg_guard.evaluate("write_file", {"path": "projet/.hermes/config.yaml", "content": "x"},
                                             env=self.env), "config.yaml")


if __name__ == "__main__":
    unittest.main()
