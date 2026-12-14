from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "skills/paperclip-question-cards/scripts/cards.py"
SPEC = importlib.util.spec_from_file_location("question_cards", SCRIPT)
assert SPEC and SPEC.loader
cards = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cards)
# Synthetic fixtures only: never posted and not evidence of a real attachment.
ATTACHMENT = "00000000-0000-4000-8000-000000000001"
ISSUE = "00000000-0000-4000-8000-000000000002"
HREF = f"/api/attachments/{ATTACHMENT}/content"


def preference():
    return {"intent": "preference", "title": "Test local", "context": "Choix du format, sans envoi.",
            "idempotencyKey": "test-format-v1", "questions": [{"id": "format", "prompt": "Quel format ?",
            "helpText": "Court recommandé : moins de lecture.", "options": [
                {"id": "short", "label": "Court", "recommended": True},
                {"id": "long", "label": "Détaillé"},
                {"id": "adjust", "label": "À ajuster, je précise", "requiresText": True}]}]}


def review():
    return {"intent": "artifact_review", "title": "Texte de test", "context": "Arbitrer le passage de test.",
            "idempotencyKey": "test-review-v1", "issueId": ISSUE, "recommendation": "Version plus précise.",
            "items": [{"id": "passage", "label": "Passage de test", "excerpt": "Texte exact du fixture.",
                       "changes": "Clarifier le sujet.", "attachmentId": ATTACHMENT, "href": HREF}]}


def codes(body, **kwargs):
    return {w["code"] for w in cards.lint(body, **kwargs)}


class GenerationTest(unittest.TestCase):
    def test_recommended_answer_is_marked_in_its_label(self):
        options = cards.build(preference())["payload"]["questions"][0]["options"]
        self.assertEqual("Court (recommandée)", options[0]["label"])
        self.assertNotIn("recommended", options[0])
        self.assertEqual("Détaillé", options[1]["label"])
        self.assertNotIn("RECOMMENDED_NOT_IN_LABEL", codes(cards.build(preference())))

    def test_already_marked_label_not_doubled_and_unmarked_question_refused(self):
        spec = preference()
        spec["questions"][0]["options"][0] = {"id": "short", "label": "Court (Recommandée)", "recommended": True}
        self.assertEqual("Court (Recommandée)", cards.build(spec)["payload"]["questions"][0]["options"][0]["label"])
        spec["questions"][0]["options"][0] = {"id": "short", "label": "Court"}
        with self.assertRaises(ValueError):
            cards.build(spec)

    def test_external_body_without_marked_recommendation_warns(self):
        body = cards.build(preference())
        body["payload"]["questions"][0]["options"][0]["label"] = "Court"
        self.assertIn("RECOMMENDED_NOT_IN_LABEL", codes(body))

    def test_question_defaults_are_explicit_and_no_source_mutation(self):
        spec = preference()
        original = copy.deepcopy(spec)
        body = cards.build(spec)
        self.assertEqual(spec, original)
        self.assertEqual(body["resolverPolicy"], "human_only")
        self.assertEqual(body["continuationPolicy"], "wake_assignee")
        q = body["payload"]["questions"][0]
        self.assertEqual(q["selectionMode"], "single")
        self.assertTrue(q["required"])
        self.assertFalse(q["allowOther"])
        self.assertTrue(next(o for o in q["options"] if o["id"] == "adjust")["freeText"])
        self.assertNotIn("requiresText", cards.encoded(body))
        self.assertNotIn("issueId", body)
        self.assertNotIn("warnings", body)

    def test_literal_identifiers_and_links_never_repaired(self):
        spec = review()
        spec["items"][0]["attachmentId"] = "BAD__Id"
        spec["items"][0]["href"] = "/api/attachments/Not-normalised/content"
        item = cards.build(spec)["payload"]["items"][0]
        self.assertEqual(item["attachmentId"], "BAD__Id")
        self.assertEqual(item["href"], spec["items"][0]["href"])

    def test_supersede_on_user_comment_defaults_off(self):
        # MON-1079 : attribution authorType flaky côté Paperclip sur les commentaires
        # de fin de run ; true expose la carte à une expiration prématurée.
        pref = cards.build(preference())
        self.assertFalse(pref["payload"]["supersedeOnUserComment"])
        spec = preference()
        spec["supersedeOnUserComment"] = True
        self.assertTrue(cards.build(spec)["payload"]["supersedeOnUserComment"])

        rev = cards.build(review())
        self.assertFalse(rev["payload"]["supersedeOnUserComment"])
        spec = review()
        spec["supersedeOnUserComment"] = True
        self.assertTrue(cards.build(spec)["payload"]["supersedeOnUserComment"])

    def test_review_has_excerpt_changes_link_and_reason(self):
        body = cards.build(review())
        self.assertEqual(body["kind"], "request_item_verdicts")
        self.assertEqual(body["payload"]["requireReasonOn"], ["reject", "defer"])
        self.assertEqual(body["payload"]["verdicts"], ["approve", "reject", "defer"])
        self.assertFalse(body["payload"]["allowBulkApprove"])
        preview = body["payload"]["items"][0]["previewMarkdown"]
        for text in ("Texte exact du fixture.", "Clarifier le sujet.", HREF):
            self.assertIn(text, preview)

    def test_free_branch_added_when_absent(self):
        spec = preference()
        spec["questions"][0]["options"] = [{"id": "short", "label": "Court", "recommended": True}, {"id": "long", "label": "Long"}]
        options = cards.build(spec)["payload"]["questions"][0]["options"]
        free = [o for o in options if o.get("freeText")]
        self.assertEqual(len(free), 1)
        self.assertEqual(free[0]["id"], "autre")
        self.assertEqual(free[0]["label"], "Autre / préciser")

    def test_open_question_disguised_as_choice_is_refused(self):
        # MON-626/617 (2026-10-30) : une seule option texte libre = carte « décision » sans choix.
        for options in ([{"id": "texte", "label": "Je décris", "requiresText": True}],
                        [{"id": "seul", "label": "Seule option"}]):
            spec = preference()
            spec["questions"][0]["options"] = options
            with self.assertRaisesRegex(ValueError, "2 réponses concrètes"):
                cards.build(spec)

    def test_external_open_question_and_english_card_warn(self):
        body = cards.build(preference())
        question = body["payload"]["questions"][0]
        question["options"] = [o for o in question["options"] if o.get("freeText")]
        self.assertIn("OPEN_QUESTION_AS_CHOICE", codes(body))
        body = cards.build(preference())
        body["payload"]["questions"][0]["prompt"] = "Which repository must I use for the Terragrunt CLI?"
        self.assertIn("NOT_FRENCH", codes(body))
        self.assertNotIn("NOT_FRENCH", codes(cards.build(preference())))

    def test_free_branch_never_duplicated(self):
        spec = preference()
        options = cards.build(spec)["payload"]["questions"][0]["options"]
        self.assertEqual(len([o for o in options if o.get("freeText")]), 1)
        self.assertNotIn("autre", {o["id"] for o in options})

    def test_external_body_without_free_branch_warns(self):
        body = cards.build(preference())
        body["payload"]["questions"][0]["options"] = [
            o for o in body["payload"]["questions"][0]["options"] if not o.get("freeText")
        ]
        self.assertIn("FREE_BRANCH_MISSING", codes(body))

    def test_artifact_review_defers_require_a_reason(self):
        body = cards.build(review())
        body["payload"]["requireReasonOn"] = ["reject"]
        self.assertIn("DEFER_WITHOUT_REASON", codes(body))

    def test_plan_confirmation_intent_is_gone(self):
        with self.assertRaises(ValueError):
            cards.build({"intent": "plan_confirmation", "title": "Valider le plan", "context": "Contexte."})

    def test_confirmation_keeps_reject_reason(self):
        body = {"kind": "request_confirmation", "title": "Déployer en production", "summary": "La RC est verte.",
                "payload": {"version": 1, "target": {"type": "custom", "key": "prod-v1"}, "prompt": "Déployer ?",
                            "rejectRequiresReason": False, "detailsMarkdown": "Oui : déploiement. Non : rien."}}
        found = codes(body)
        self.assertIn("CONFIRMATION_REJECT_WITHOUT_REASON", found)
        self.assertFalse({c for c in found if c.startswith("PLAN_")})

    def test_missing_reference_not_invented(self):
        spec = review()
        spec["items"][0].pop("href")
        spec["items"][0].pop("attachmentId")
        body = cards.build(spec)
        self.assertNotIn("href", body["payload"]["items"][0])
        self.assertIn("DIRECT_LINK_MISSING", codes(body))
        self.assertIn("REFERENCE_UNVERIFIED", codes(body))

    def test_only_supported_intents_generated(self):
        with self.assertRaises(ValueError):
            cards.build({"intent": "publish"})

    def test_freetext_contract_remains_visible_as_warning(self):
        self.assertIn("TEXT_RESPONSE_CONTRACT", codes(cards.build(preference())))

    def test_dead_precision_is_marked_heuristic(self):
        body = cards.build(preference())
        next(o for o in body["payload"]["questions"][0]["options"] if o["id"] == "adjust")["freeText"] = False
        warnings = cards.lint(body)
        warning = next(w for w in warnings if w["code"] == "PRECISION_WITHOUT_FIELD")
        self.assertTrue(warning["heuristic"])

    def test_loose_policy_and_missing_key_warn(self):
        body = cards.build(preference())
        body["resolverPolicy"] = "anyone"
        body.pop("idempotencyKey")
        self.assertTrue({"HUMAN_RESOLVER", "IDEMPOTENCY_MISSING"}.issubset(codes(body)))

    def test_missing_preview_and_reason_warn(self):
        body = cards.build(review())
        body["payload"]["items"][0]["previewMarkdown"] = ""
        body["payload"]["requireReasonOn"] = []
        self.assertTrue({"PREVIEW_MISSING", "REJECT_WITHOUT_REASON"}.issubset(codes(body)))

    def test_snapshot_exact_match_and_wrong_issue(self):
        body = cards.build(review())
        evidence = {"issueId": ISSUE, "attachments": [{"id": ATTACHMENT, "issueId": ISSUE, "contentPath": HREF}]}
        warnings = codes(body, evidence=evidence, issue_id=ISSUE)
        self.assertNotIn("REFERENCE_UNVERIFIED", warnings)
        self.assertNotIn("REFERENCE_NOT_IN_SNAPSHOT", warnings)
        self.assertIn("REFERENCE_UNVERIFIED", codes(body, evidence=evidence, issue_id="other"))
        evidence["attachments"][0]["issueId"] = "other"
        self.assertIn("REFERENCE_NOT_IN_SNAPSHOT", codes(body, evidence=evidence, issue_id=ISSUE))

    def test_attachment_link_mismatch(self):
        body = cards.build(review())
        body["payload"]["items"][0]["href"] = "/api/attachments/not-the-id/content"
        self.assertIn("ATTACHMENT_LINK_MISMATCH", codes(body))

    def test_local_or_bad_links_warn_without_crashing(self):
        for link in ("http://localhost:3100/file", "file:///home/secret", "//host/path", "http://[invalid"):
            with self.subTest(link=link):
                body = cards.build(review())
                body["payload"]["items"][0]["href"] = link
                self.assertIn("UNSAFE_OR_LOCAL_LINK", codes(body))

    def test_partial_invalid_payloads_do_not_crash_linter(self):
        for body in (None, [], {}, {"payload": []}, {"kind": "ask_user_questions", "payload": {"questions": [None]}}):
            with self.subTest(body=body):
                self.assertIsInstance(cards.lint(body), list)

    def test_missing_native_module_never_claims_validation(self):
        result = cards.native_check(cards.build(preference()), Path("/nonexistent/schema.mjs"))
        self.assertFalse(result["checked"])
        self.assertIsNone(result["valid"])

    def test_report_hash_binds_to_body(self):
        body = cards.build(preference())
        with patch.object(cards, "native_check", return_value={"checked": True, "valid": True, "findings": []}):
            report = cards.report_for(body)
        self.assertEqual(report["bodySha256"], hashlib.sha256(cards.encoded(body).encode()).hexdigest())
        self.assertFalse(report["posted"])
        self.assertEqual(report["mode"], "generate_only")


@unittest.skipUnless(cards.SCHEMA.is_file(), "Installed Paperclip schema required")
class InstalledSchemaTest(unittest.TestCase):
    def test_generated_cards_pass_real_schema(self):
        for spec in (preference(), review()):
            with self.subTest(intent=spec["intent"]):
                result = cards.native_check(cards.build(spec))
                self.assertTrue(result["checked"])
                self.assertTrue(result["valid"], result)

    def test_duplicate_options_and_multiple_free_text_rejected_by_native_schema(self):
        body = cards.build(preference())
        options = body["payload"]["questions"][0]["options"]
        options[0]["freeText"] = True
        options[1]["id"] = options[0]["id"]
        result = cards.native_check(body)
        self.assertFalse(result["valid"])
        self.assertGreaterEqual(len(result["findings"]), 2)

    def test_unknown_fields_not_silently_certified(self):
        body = cards.build(preference())
        body["payload"]["questions"][0]["options"][0]["recommended"] = True
        result = cards.native_check(body)
        self.assertTrue(result["valid"])
        self.assertIn("UNKNOWN_FIELD", {w["code"] for w in result["findings"]})

    def test_invalid_literal_uuid_not_repaired(self):
        body = cards.build(review())
        body["payload"]["items"][0]["attachmentId"] = "bad-id"
        self.assertFalse(cards.native_check(body)["valid"])

    def test_native_trim_warns_without_rewriting_supplied_values(self):
        body = cards.build(preference())
        question = body["payload"]["questions"][0]
        question["id"] = " q "
        question["options"][0]["id"] = " o "
        original = copy.deepcopy(body)
        result = cards.native_check(body)
        self.assertTrue(result["valid"])
        paths = {w["path"] for w in result["findings"] if w["code"] == "NATIVE_TRANSFORM"}
        self.assertIn("payload.questions.0.id", paths)
        self.assertIn("payload.questions.0.options.0.id", paths)
        self.assertEqual(body, original)


class CommandTest(unittest.TestCase):
    def run_cli(self, *args, data=None):
        return subprocess.run([sys.executable, str(SCRIPT), *args], input=data, capture_output=True, text=True)

    def test_build_produces_pure_json_stdout_and_separate_report(self):
        result = self.run_cli("build", "-", data=json.dumps(preference()))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["kind"], "ask_user_questions")
        self.assertFalse(json.loads(result.stderr)["posted"])

    def test_advisory_contract_error_still_outputs_body(self):
        body = cards.build(preference())
        body["payload"]["version"] = 2
        result = self.run_cli("check", "-", data=json.dumps(body))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(json.loads(result.stdout)["nativeSchema"]["valid"])

    def test_output_files_exclusive_and_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "card.json"
            report = Path(tmp) / "report.json"
            result = self.run_cli("build", "-", "--output", str(output), "--report", str(report), data=json.dumps(preference()))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(output.read_text())["kind"], "ask_user_questions")
            self.assertFalse(json.loads(report.read_text())["posted"])
            original = output.read_bytes()
            again = self.run_cli("build", "-", "--output", str(output), data=json.dumps(preference()))
            self.assertEqual(again.returncode, 2)
            self.assertEqual(original, output.read_bytes())
            same = self.run_cli("build", "-", "--output", str(Path(tmp) / "same"), "--report", str(Path(tmp) / "same"), data=json.dumps(preference()))
            self.assertEqual(same.returncode, 2)
            self.assertFalse((Path(tmp) / "same").exists())

    def test_duplicate_keys_and_non_json_constants_rejected(self):
        for data in ('{"intent":"preference","intent":"artifact_review"}', '{"x": NaN}'):
            result = self.run_cli("build", "-", data=data)
            self.assertEqual(result.returncode, 2)
            self.assertFalse(result.stdout)

    def test_no_post_command_or_network_client(self):
        source = SCRIPT.read_text()
        for text in ("urlopen", "requests.", "http.client", "PAPERCLIP_API_KEY", "PAPERCLIP_RUN_ID"):
            self.assertNotIn(text, source)
        self.assertNotEqual(self.run_cli("post", "-").returncode, 0)

    def test_malformed_collections_return_documented_input_error(self):
        malformed = [
            {"intent": "preference", "questions": [None]},
            {"intent": "preference", "questions": None},
            {"intent": "preference", "questions": [{"options": [None]}]},
            {"intent": "preference", "questions": [{"options": "not-a-list"}]},
            {"intent": "artifact_review", "items": [None]},
            {"intent": "artifact_review", "items": {}},
        ]
        for spec in malformed:
            with self.subTest(spec=spec):
                result = self.run_cli("build", "-", data=json.dumps(spec))
                self.assertEqual(result.returncode, 2)
                self.assertIn("INPUT_OUTPUT_ERROR", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(result.stdout)


if __name__ == "__main__":
    unittest.main()
