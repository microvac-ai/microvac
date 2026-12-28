"""Relevé du quota d'abonnement par `microvac-guard` (ADR Microvac 0041), sans réseau ni Hermes."""
from __future__ import annotations

import importlib.util
import io
import json
import os
import sys
import tempfile
import types
import unittest
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Optional
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
PLUGIN = ROOT / "plugins" / "microvac-guard"
sys.path.insert(0, str(PLUGIN))

import mg_quota  # noqa: E402  # type: ignore[import-not-found]
import pg_deadline  # noqa: E402  # type: ignore[import-not-found]


@dataclass(frozen=True)
class Window:
    label: str
    used_percent: Optional[float] = None
    reset_at: Optional[datetime] = None
    scope: str = "account"


@dataclass(frozen=True)
class Snapshot:
    provider: str
    windows: tuple = ()
    plan: Optional[str] = None
    identity: Optional[str] = None
    unavailable_reason: Optional[str] = None
    raw: Optional[dict] = None
    fetched_at: datetime = field(default_factory=lambda: datetime(2026, 12, 21, 10, tzinfo=timezone.utc))


RESET = datetime(2026, 12, 21, 13, 0, tzinfo=timezone.utc)
NOW = datetime(2026, 12, 21, 10, 0, 0, 123456, tzinfo=timezone.utc)

CODEX = Snapshot(
    provider="openai-codex", plan="Plus", identity="codex:acct:user",
    windows=(Window("Session", 42.5, RESET), Window("Weekly", 61, datetime(2026, 12, 25, tzinfo=timezone.utc))),
    raw={"rate_limit": {"primary_window": {"limit_window_seconds": 18000},
                        "secondary_window": {"limit_window_seconds": 604800}}},
)


class SnapshotContractTest(unittest.TestCase):
    def test_codex_au_format_du_contrat(self):
        snapshot = mg_quota.build_snapshot(
            [mg_quota.Credential("openai-codex", "tok")], lambda c: (CODEX, None, "fp:x"), now=NOW)
        self.assertEqual(snapshot, {
            "version": 1,
            "fetchedAt": "2026-12-21T10:00:00Z",
            "accounts": [{
                "provider": "openai-codex", "identity": "codex:acct:user", "plan": "Plus", "error": None,
                "fetchedAt": "2026-12-21T10:00:00Z",
                "windows": [
                    {"key": "5h", "label": "Session", "windowSec": 18000, "usedPercent": 42.5,
                     "resetsAt": "2026-12-21T13:00:00Z"},
                    {"key": "7d", "label": "Weekly", "windowSec": 604800, "usedPercent": 61.0,
                     "resetsAt": "2026-12-25T00:00:00Z"},
                ],
            }],
        })

    def test_cles_des_fenetres(self):
        self.assertEqual(mg_quota.window_key(18000, "x"), "5h")
        self.assertEqual(mg_quota.window_key(604800, "x"), "7d")
        self.assertEqual(mg_quota.window_key(86400, "Daily"), "86400s")
        self.assertEqual(mg_quota.window_key(None, "API key quota"), "api key quota")

    def test_codex_hebdo_seul_garde_sa_duree(self):
        weekly_only = Snapshot(provider="openai-codex", windows=(Window("Weekly", 10),),
                               raw={"rate_limit": {"primary_window": {"limit_window_seconds": 604800}}})
        [window] = mg_quota.snapshot_windows(weekly_only)
        self.assertEqual((window["key"], window["windowSec"], window["resetsAt"]), ("7d", 604800, None))

    def test_anthropic_fenetres_de_modele_ecartees(self):
        snap = Snapshot(provider="anthropic", windows=(
            Window("Current session", 12), Window("Current week", 30),
            Window("Opus week", 80, scope="model"), Window("Sonnet week", None)))
        self.assertEqual([w["key"] for w in mg_quota.snapshot_windows(snap)], ["5h", "7d"])

    def test_compte_en_echec_sans_fenetre_et_les_autres_lus(self):
        def fetch(credential):
            if credential.api_key == "bad":
                return None, "HTTPStatusError: HTTP 401 Unauthorized", "fp:bad"
            if credential.api_key == "boom":
                raise RuntimeError("secret token sk-123 in message")
            if credential.api_key == "limited":
                return Snapshot("openrouter", unavailable_reason="Rate limited; retry after 10:00",
                                windows=(Window("API key quota", 5),)), None, None
            return CODEX, None, None

        snapshot = mg_quota.build_snapshot([
            mg_quota.Credential("openai-codex", "bad"),
            mg_quota.Credential("anthropic", "boom"),
            mg_quota.Credential("openrouter", "limited"),
            mg_quota.Credential("openai-codex", "good"),
            mg_quota.Credential("openai-codex", "good-same-account"),
        ], fetch, now=NOW)
        accounts = snapshot["accounts"]
        self.assertEqual([(a["provider"], a["identity"], a["error"]) for a in accounts], [
            ("openai-codex", "fp:bad", "HTTPStatusError: HTTP 401 Unauthorized"),
            ("anthropic", None, "RuntimeError"),
            ("openrouter", None, "Rate limited; retry after 10:00"),
            ("openai-codex", "codex:acct:user", None),
        ])
        self.assertTrue(all(a["windows"] == [] for a in accounts[:3]))
        self.assertNotIn("sk-123", json.dumps(snapshot))

    def test_un_compte_lisible_ne_disparait_pas_derriere_une_erreur_du_meme_compte(self):
        credentials = [mg_quota.Credential("openai-codex", "bad"), mg_quota.Credential("openai-codex", "good")]

        def fetch(credential):
            if credential.api_key == "bad":
                return None, "unavailable", "codex:acct:user"
            return CODEX, None, "codex:acct:user"

        [account] = mg_quota.build_snapshot(credentials, fetch, now=NOW)["accounts"]
        self.assertIsNone(account["error"])
        self.assertEqual(account["windows"][0]["usedPercent"], 42.5)

        [account] = mg_quota.build_snapshot(list(reversed(credentials)), fetch, now=NOW)["accounts"]
        self.assertIsNone(account["error"])
        self.assertEqual(account["windows"][0]["usedPercent"], 42.5)

    def test_aucune_lecture_sans_erreur_nommee(self):
        [account] = mg_quota.build_snapshot(
            [mg_quota.Credential("openai-codex", "t")], lambda c: (None, None, None), now=NOW)["accounts"]
        self.assertEqual((account["error"], account["windows"]), ("no usage reported", []))


class SharedAccountCacheTest(unittest.TestCase):
    """Les profils d'une machine partagent les mêmes comptes (un abonnement Claude derrière quinze
    profils) : l'endpoint d'usage limite par compte, donc une lecture vaut pour tous un moment."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.clock = [NOW.replace(microsecond=0).timestamp()]
        self.cache = mg_quota.AccountCache(Path(self.tmp.name), clock=lambda: self.clock[0])
        self.calls = []

    def snap(self, fetch):
        def counted(credential):
            self.calls.append(credential.api_key)
            return fetch(credential)
        return mg_quota.build_snapshot([mg_quota.Credential("openai-codex", "sk-secret-123")], counted, now=NOW,
                                       identify=lambda c: "codex:acct:user", cache=self.cache)

    def test_une_lecture_recente_du_compte_evite_l_appel(self):
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.clock[0] += mg_quota.SHARED_FRESH_SEC - 1
        second = self.snap(lambda c: (_ for _ in ()).throw(AssertionError("appel réseau")))
        self.assertEqual(self.calls, ["sk-secret-123"])
        self.assertEqual(second["accounts"], first["accounts"])

    def test_reutilisation_du_cache_conserve_la_date_de_mesure(self):
        self.clock[0] = NOW.timestamp()
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.clock[0] += mg_quota.SHARED_FRESH_SEC + 1
        fallback = mg_quota.build_snapshot(
            [mg_quota.Credential("openai-codex", "test-token")],
            lambda c: (None, "Rate limited", "codex:acct:user"),
            now=datetime.fromtimestamp(self.clock[0], tz=timezone.utc),
            identify=lambda c: "codex:acct:user", cache=self.cache,
        )
        self.assertEqual(fallback["accounts"], first["accounts"])
        self.assertEqual(fallback["accounts"][0]["fetchedAt"], first["fetchedAt"])
        self.assertNotEqual(fallback["fetchedAt"], first["fetchedAt"])

    def test_ancienne_mesure_du_fournisseur_ne_rajeunie_pas(self):
        self.clock[0] += 90
        result = mg_quota.build_snapshot(
            [mg_quota.Credential("openai-codex", "test-token")],
            lambda c: (CODEX, None, "codex:acct:user"),
            now=datetime.fromtimestamp(self.clock[0], tz=timezone.utc),
            identify=lambda c: "codex:acct:user", cache=self.cache,
        )
        self.assertEqual(result["accounts"][0]["fetchedAt"], "2026-12-21T10:00:00Z")
        self.assertEqual(result["fetchedAt"], "2026-12-21T10:01:30Z")
        self.assertIsNone(self.cache.get("openai-codex", "codex:acct:user", mg_quota.SHARED_FRESH_SEC))

    def test_au_dela_de_la_fraicheur_on_relit(self):
        self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.clock[0] += mg_quota.SHARED_FRESH_SEC + 1
        self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.assertEqual(self.calls, ["sk-secret-123", "sk-secret-123"])

    def test_limite_de_debit_repli_sur_la_derniere_lecture_bornee(self):
        limited = Snapshot("openai-codex", unavailable_reason="Rate limited; retry after in 3m")
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.clock[0] += mg_quota.SHARED_FALLBACK_SEC - 1
        fallback = self.snap(lambda c: (limited, None, "codex:acct:user"))
        self.assertEqual(fallback["accounts"], first["accounts"])
        self.clock[0] += 2
        [stale] = self.snap(lambda c: (limited, None, "codex:acct:user"))["accounts"]
        self.assertEqual((stale["error"], stale["windows"]), ("Rate limited; retry after in 3m", []))

    def test_exception_de_lecture_utilise_le_repli_borne_du_compte_identifie(self):
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))["accounts"][0]
        self.clock[0] += mg_quota.SHARED_FRESH_SEC + 1

        def failed(_credential):
            raise RuntimeError("network failure")

        [account] = self.snap(failed)["accounts"]
        self.assertEqual(account, first)
        self.clock[0] += mg_quota.SHARED_FALLBACK_SEC
        [expired] = self.snap(failed)["accounts"]
        self.assertEqual(expired["error"], "RuntimeError")
        self.assertEqual(expired["windows"], [])

    def test_une_erreur_n_ecrase_pas_la_derniere_lecture(self):
        self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        self.clock[0] += mg_quota.SHARED_FRESH_SEC + 1
        self.snap(lambda c: (None, "HTTPStatusError: HTTP 500", "codex:acct:user"))
        self.clock[0] += 1
        [account] = self.snap(lambda c: (Snapshot("openai-codex", unavailable_reason="Rate limited"), None, "codex:acct:user"))["accounts"]
        self.assertEqual(account["windows"][0]["usedPercent"], 42.5)

    def test_une_lecture_ancienne_ne_remplace_pas_la_plus_recente(self):
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))["accounts"][0]
        newer = {**first, "fetchedAt": "2026-12-21T10:00:30Z"}
        self.clock[0] += 30
        self.cache.put(newer)
        self.cache.put(first)
        self.assertEqual(self.cache.get("openai-codex", "codex:acct:user", 300), newer)

    def test_date_future_n_ecrase_pas_la_mesure_valide(self):
        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))["accounts"][0]
        self.cache.put({**first, "fetchedAt": "2026-12-21T11:00:00Z"})
        self.assertEqual(self.cache.get("openai-codex", "codex:acct:user", 300), first)

    def test_cache_verrouille_ne_bloque_pas_et_ne_remplace_pas_la_mesure(self):
        import fcntl

        first = self.snap(lambda c: (CODEX, None, "codex:acct:user"))["accounts"][0]
        lock_path = self.cache._path("openai-codex", "codex:acct:user").with_suffix(".lock")
        with lock_path.open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.clock[0] += 30
            self.cache.put({**first, "fetchedAt": "2026-12-21T10:00:30Z"})
        self.assertEqual(self.cache.get("openai-codex", "codex:acct:user", 300), first)

    def test_cache_illisible_sans_effet(self):
        Path(self.tmp.name, "garbage.json").write_text("{")
        self.cache = mg_quota.AccountCache(Path(self.tmp.name, "absent", "x"), clock=lambda: self.clock[0])
        [account] = self.snap(lambda c: (CODEX, None, "codex:acct:user"))["accounts"]
        self.assertIsNone(account["error"])

    def test_pas_de_jeton_dans_le_cache(self):
        self.snap(lambda c: (CODEX, None, "codex:acct:user"))
        content = "".join(p.read_text() for p in Path(self.tmp.name).rglob("*.json"))
        self.assertIn("codex:acct:user", content)
        self.assertNotIn("sk-secret-123", content)


class FakeApi:
    def __init__(self, credentials, snapshots):
        self._credentials = credentials
        self._snapshots = snapshots

    def credentials(self, *, strict_pool=False):
        return self._credentials

    def fetch(self, credential):
        return self._snapshots[credential.api_key], None, None


class CliTest(unittest.TestCase):
    def test_identity_probe_reads_current_credentials_without_fetching_quota(self):
        out, err = io.StringIO(), io.StringIO()
        credentials = [mg_quota.Credential("anthropic", "first"), mg_quota.Credential("anthropic", "second")]
        api = FakeApi(credentials, {})
        api._identity = lambda credential: {"first": "fp:one", "second": "fp:two"}[credential.api_key]
        code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", json=True, identities=True), lambda: api, out, err)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out.getvalue()), {"version": 1, "accounts": [
            {"provider": "anthropic", "identity": "fp:one"},
            {"provider": "anthropic", "identity": "fp:two"},
        ]})
        self.assertEqual(err.getvalue(), "")
        self.assertNotIn("first", out.getvalue())

    def test_identity_probe_preserves_unknown_and_fails_closed_on_exception(self):
        out, err = io.StringIO(), io.StringIO()
        api = FakeApi([mg_quota.Credential("anthropic", "t")], {})
        api._identity = lambda credential: None
        self.assertEqual(mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err), 0)
        self.assertEqual(json.loads(out.getvalue())["accounts"], [{"provider": "anthropic", "identity": None}])
        out, err = io.StringIO(), io.StringIO()
        api._identity = lambda credential: (_ for _ in ()).throw(ValueError("sensitive"))
        self.assertNotEqual(mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err), 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("sensitive", err.getvalue())

    def test_json_sur_stdout_et_code_0(self):
        out, err = io.StringIO(), io.StringIO()
        api = FakeApi([mg_quota.Credential("openai-codex", "t")], {"t": CODEX})
        code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", json=True), lambda: api, out, err)
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue())
        self.assertEqual(payload["version"], 1)
        self.assertEqual(payload["accounts"][0]["windows"][0]["key"], "5h")
        self.assertEqual(err.getvalue(), "")

    def test_hermes_trop_ancien_code_non_nul_et_stdout_vide(self):
        out, err = io.StringIO(), io.StringIO()

        def too_old():
            raise mg_quota.HermesTooOld("agent.account_usage.fetch_account_usage introuvable")

        code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", json=True), too_old, out, err)
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertIn("Hermes trop ancien", err.getvalue())

    def test_sous_commande_absente(self):
        out, err = io.StringIO(), io.StringIO()
        self.assertEqual(mg_quota.handle_cli(SimpleNamespace(microvac_command=None), FakeApi, out, err), 2)
        self.assertEqual(out.getvalue(), "")

    def test_argparse(self):
        import argparse
        parser = argparse.ArgumentParser()
        mg_quota.setup_cli(parser)
        args = parser.parse_args(["quota", "--json"])
        self.assertEqual((args.microvac_command, args.json, args.func), ("quota", True, mg_quota.handle_cli))
        identity_args = parser.parse_args(["quota", "--json", "--identities"])
        self.assertTrue(identity_args.identities)


class HermesUsageTest(unittest.TestCase):
    def test_identity_probe_rejects_unexamined_anthropic_pool(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {"anthropic": [{"id": "account"}]}
        provider = types.ModuleType("hermes_cli.runtime_provider")
        provider.resolve_requested_provider = lambda _: "anthropic"
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "hermes_cli.runtime_provider": provider}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_has_usage", side_effect=lambda slug, **_: slug == "anthropic"), \
                mock.patch.object(api, "_ambient_token", return_value="ambient"):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
            self.assertEqual(len(api.credentials()), 1)
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")

    def test_identity_probe_rejects_usage_capability_lookup_failure(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {}
        provider = types.ModuleType("hermes_cli.runtime_provider")
        provider.resolve_requested_provider = lambda _: "openai-codex"
        usage_cache = types.ModuleType("agent.account_usage_cache")
        usage_cache.has_account_usage = mock.Mock(side_effect=RuntimeError("private detail"))
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "hermes_cli.runtime_provider": provider, "agent": types.ModuleType("agent"),
                   "agent.account_usage_cache": usage_cache}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_ambient_token", return_value=None):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
            self.assertEqual(api.credentials(), [])
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private detail", err.getvalue())

    def test_identity_probe_rejects_live_pool_entry_without_token(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {"openai-codex": [{"id": "missing"}]}
        provider = types.ModuleType("hermes_cli.runtime_provider")
        provider.resolve_requested_provider = lambda _: "openai-codex"
        pool = types.ModuleType("agent.credential_pool")
        pool.STATUS_DEAD = "dead"
        pool.PooledCredential = SimpleNamespace(from_dict=lambda *_: SimpleNamespace(
            last_status="active", runtime_api_key=None, source="manual", runtime_base_url=None))
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "hermes_cli.runtime_provider": provider, "agent": types.ModuleType("agent"),
                   "agent.credential_pool": pool}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_has_usage", side_effect=lambda slug, **_: slug == "openai-codex"), \
                mock.patch.object(api, "_ambient_token", return_value=None):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
            self.assertEqual(api.credentials(), [])
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")

    def test_identity_probe_rejects_provider_resolution_failure(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {}
        provider = types.ModuleType("hermes_cli.runtime_provider")
        provider.resolve_requested_provider = mock.Mock(side_effect=RuntimeError("private detail"))
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "hermes_cli.runtime_provider": provider}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_ambient_token", return_value=None):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
            self.assertEqual(api.credentials(), [])
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private detail", err.getvalue())

    def test_identity_probe_rejects_ambient_credential_read_failure(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {}
        auth.get_provider_auth_state = mock.Mock(side_effect=RuntimeError("private detail"))
        provider = types.ModuleType("hermes_cli.runtime_provider")
        provider.resolve_requested_provider = lambda _: "openai-codex"
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "hermes_cli.runtime_provider": provider}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_has_usage", side_effect=lambda slug, **_: slug == "openai-codex"):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
            self.assertEqual(api.credentials(), [])
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private detail", err.getvalue())

    def test_identity_probe_rejects_unreadable_pool_entry(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = lambda: {"openai-codex": [{"bad": True}]}
        pool = types.ModuleType("agent.credential_pool")
        pool.STATUS_DEAD = "dead"
        pool.PooledCredential = SimpleNamespace(from_dict=mock.Mock(side_effect=ValueError("private detail")))
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        out, err = io.StringIO(), io.StringIO()
        modules = {"hermes_cli": types.ModuleType("hermes_cli"), "hermes_cli.auth": auth,
                   "agent": types.ModuleType("agent"), "agent.credential_pool": pool}
        with mock.patch.dict(sys.modules, modules), mock.patch.object(api, "_has_usage", return_value=True), \
                mock.patch.object(api, "_ambient_token", return_value=None):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private detail", err.getvalue())

    def test_identity_probe_rejects_unreadable_credential_pool(self):
        auth = types.ModuleType("hermes_cli.auth")
        auth.read_credential_pool = mock.Mock(side_effect=RuntimeError("private detail"))
        cli = types.ModuleType("hermes_cli")
        api = mg_quota.HermesUsage.__new__(mg_quota.HermesUsage)
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, {"hermes_cli": cli, "hermes_cli.auth": auth}), \
                mock.patch.object(api, "_ambient_token", return_value=None):
            code = mg_quota.handle_cli(SimpleNamespace(microvac_command="quota", identities=True), lambda: api, out, err)
        self.assertNotEqual(code, 0)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private detail", err.getvalue())

    def _modules(self, fetch):
        agent = types.ModuleType("agent")
        usage = types.ModuleType("agent.account_usage")
        usage.fetch_account_usage = fetch
        usage.describe_fetch_error = lambda exc: f"{type(exc).__name__}: described"
        agent.account_usage = usage
        return {"agent": agent, "agent.account_usage": usage}

    def test_sans_hermes_trop_ancien(self):
        with mock.patch.dict(sys.modules, {"agent": None, "agent.account_usage": None}):
            with self.assertRaises(mg_quota.HermesTooOld):
                mg_quota.HermesUsage()

    def test_sans_lecture_seule_trop_ancien(self):
        def fetch_account_usage(provider, *, base_url=None, api_key=None):
            raise AssertionError("never called")

        with mock.patch.dict(sys.modules, self._modules(fetch_account_usage)):
            with self.assertRaises(mg_quota.HermesTooOld):
                mg_quota.HermesUsage()

    def test_lecture_seule_avec_la_cle_explicite(self):
        calls = []

        def fetch_account_usage(provider, *, base_url=None, api_key=None, read_only=False,
                                identity_id=None, on_error=None):
            calls.append((provider, base_url, api_key, read_only))
            if api_key == "bad":
                on_error(RuntimeError("401"))
                return None
            return CODEX

        with mock.patch.dict(sys.modules, self._modules(fetch_account_usage)):
            api = mg_quota.HermesUsage()
            good = api.fetch(mg_quota.Credential("openai-codex", "tok", "https://chatgpt.com/backend-api/codex"))
            bad = api.fetch(mg_quota.Credential("openai-codex", "bad"))
        self.assertIs(good[0], CODEX)
        self.assertEqual(bad[:2], (None, "RuntimeError: described"))
        self.assertEqual(calls, [
            ("openai-codex", "https://chatgpt.com/backend-api/codex", "tok", True),
            ("openai-codex", None, "bad", True),
        ])


class RunHookTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        patcher = mock.patch.dict(os.environ, {"HERMES_HOME": str(self.home)})
        patcher.start()
        self.addCleanup(patcher.stop)
        for key in [k for k in os.environ if k.startswith("PAPERCLIP_")]:
            patch = mock.patch.dict(os.environ)
            patch.start()
            self.addCleanup(patch.stop)
            os.environ.pop(key, None)

    def _context(self, session):
        directory = self.home / pg_deadline.RUN_CONTEXT_DIR
        directory.mkdir(exist_ok=True)
        (directory / f"{session}.env").write_text("export PAPERCLIP_RUN_ID=r\n")

    def test_hors_run_rien(self):
        self.assertIsNone(mg_quota.run_target("local-a", environ={}))

    def test_run_cli_classique_sur_stderr(self):
        target = mg_quota.run_target("local-a", environ={"PAPERCLIP_RUN_ID": "run-1"})
        self.assertEqual(target, mg_quota.RunTarget(stderr=True, file=None))
        err = io.StringIO()
        mg_quota.publish("start", {"version": 1}, target, err=err)
        line = err.getvalue()
        self.assertTrue(line.startswith("MICROVAC_QUOTA "))
        self.assertEqual(json.loads(line[len("MICROVAC_QUOTA "):]), {"phase": "start", "snapshot": {"version": 1}})

    def test_run_du_gateway_dans_le_fichier_compagnon(self):
        self._context("local-root")
        target = mg_quota.run_target("local-root", environ={})
        expected = self.home / "paperclip-runs" / "local-root.quota.jsonl"
        self.assertEqual(target, mg_quota.RunTarget(stderr=False, file=expected))
        mg_quota.publish("start", {"version": 1}, target)
        mg_quota.publish("end", {"version": 1}, target)
        phases = [json.loads(line)["phase"] for line in expected.read_text().splitlines()]
        self.assertEqual(phases, ["start", "end"])

    def test_sous_agent_ne_releve_rien(self):
        self._context("local-root")
        with mock.patch.object(pg_deadline, "_parent", lambda home, sid: "local-root" if sid == "local-child" else None):
            self.assertIsNone(mg_quota.run_target("local-child", environ={}))
            self.assertIsNone(mg_quota.run_target("local-child", environ={"PAPERCLIP_RUN_ID": "run-1"}))

    def test_fin_attendue_debut_en_fond_et_erreurs_avalees(self):
        published = []
        target = mg_quota.RunTarget(stderr=True, file=None)
        with mock.patch.object(mg_quota, "run_target", lambda sid: target), \
                mock.patch.object(mg_quota, "publish", lambda phase, snap, tgt: published.append((phase, snap))):
            mg_quota.record_phase("end", "local-a", wait=True, reader=lambda: {"version": 1})
            self.assertEqual(published, [("end", {"version": 1})])

            def broken():
                raise mg_quota.HermesTooOld("old")

            mg_quota.record_phase("end", "local-a", wait=True, reader=broken)
            self.assertEqual(len(published), 1)

    def test_le_releve_en_fond_garde_le_profil_du_tour(self):
        """Dans le gateway, le profil et ses secrets sont des ContextVar (`hermes_scope`) :
        un thread nu les perd et ne voit que les identifiants du processus gateway."""
        import contextvars

        profile = contextvars.ContextVar("profile", default="gateway")
        seen = []
        target = mg_quota.RunTarget(stderr=True, file=None)
        token = profile.set("web-researcher")
        try:
            with mock.patch.object(mg_quota, "run_target", lambda sid: target), \
                    mock.patch.object(mg_quota, "publish", lambda phase, snap, tgt: None):
                mg_quota.record_phase("start", "local-a", wait=True,
                                      reader=lambda: seen.append(profile.get()) or {"version": 1})
        finally:
            profile.reset(token)
        self.assertEqual(seen, ["web-researcher"])

    def test_hooks_hors_run_sans_effet(self):
        with mock.patch.object(mg_quota, "run_target", lambda sid: None), \
                mock.patch.object(mg_quota, "read_snapshot", side_effect=AssertionError("no fetch")):
            self.assertIsNone(mg_quota.on_pre_llm_call(session_id="local-a", is_first_turn=True))
            self.assertIsNone(mg_quota.on_session_end(session_id="local-a", completed=True))

    def test_run_target_qui_casse_est_avale(self):
        with mock.patch.object(mg_quota, "run_target", side_effect=RuntimeError("boom")):
            mg_quota.record_phase("start", "local-a", wait=True)


class RegisterTest(unittest.TestCase):
    def test_enregistre_hooks_et_commande(self):
        spec = importlib.util.spec_from_file_location(
            "microvac_guard_quota_pkg", PLUGIN / "__init__.py", submodule_search_locations=[str(PLUGIN)])
        module = importlib.util.module_from_spec(spec)
        sys.modules["microvac_guard_quota_pkg"] = module
        spec.loader.exec_module(module)
        hooks, commands = {}, {}
        ctx = SimpleNamespace(
            register_hook=lambda name, fn: hooks.__setitem__(name, fn),
            register_cli_command=lambda **kw: commands.__setitem__(kw["name"], kw),
        )
        module.register(ctx)
        self.assertEqual(set(hooks), {"pre_tool_call", "transform_tool_result", "pre_llm_call", "on_session_end"})
        self.assertEqual(set(commands), {"microvac"})
        self.assertTrue(callable(commands["microvac"]["setup_fn"]))
        manifest = (PLUGIN / "plugin.yaml").read_text(encoding="utf-8")
        for hook in hooks:
            self.assertIn(f"  - {hook}", manifest)


if __name__ == "__main__":
    unittest.main()
