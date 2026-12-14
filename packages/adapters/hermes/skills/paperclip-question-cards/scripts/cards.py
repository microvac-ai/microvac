#!/usr/bin/env python3
"""Generate/lint Paperclip card JSON locally. Never sends a request."""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

SCHEMA = Path.home() / ".paperclip/cli/current/node_modules/@paperclipai/shared/dist/validators/issue.js"
SCRIPT_DIR = Path(__file__).resolve().parent
PRECISION = re.compile(r"ajust|précis|precis|décri|decri|expli|autre|other|describe|adjust", re.I)
LINK = re.compile(r"!?\[[^\]]*\]\(([^\s)]+)\)")
# Heuristique : mots-outils anglais fréquents, absents du français courant.
ENGLISH = re.compile(r"\b(the|which|what|should|would|your|you|must|will|with|and|did|have|recommended)\b", re.I)


# Marque visible de la réponse recommandée, portée par le libellé lui-même :
# les options natives n'ont pas de champ « recommended » et Antoine doit la voir
# d'un coup d'œil dans Décisions.
RECOMMENDED = re.compile(r"\(recommandée?\)", re.I)
RECOMMENDED_SUFFIX = " (recommandée)"


def has_recommended_label(options):
    return any(RECOMMENDED.search(str(o.get("label", ""))) for o in concrete_options(options))


def concrete_options(options):
    """Réponses réellement sélectionnables, hors branche libre (freeText/requiresText)."""
    return [o for o in options if isinstance(o, dict) and not o.get("freeText") and not o.get("requiresText")]


def looks_english(text):
    return len(ENGLISH.findall(text or "")) >= 2


def encoded(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def read_json(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Clé JSON dupliquée : {key}")
            result[key] = value
        return result

    def invalid_constant(_):
        raise ValueError("Constante non JSON")

    text = sys.stdin.read() if str(path) == "-" else Path(path).read_text(encoding="utf-8")
    return json.loads(text, object_pairs_hook=unique, parse_constant=invalid_constant)


def object_list(value, field):
    if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
        raise ValueError(f"{field} doit être une liste d'objets JSON.")
    return value


def build(spec):
    """Compile a small authoring spec; preserve supplied IDs, URLs and wording."""
    if not isinstance(spec, dict):
        raise ValueError("La spécification doit être un objet JSON.")
    intent = spec.get("intent")
    if intent not in ("preference", "artifact_review"):
        raise ValueError("intent doit être preference ou artifact_review ; autres types : check sur JSON natif.")
    kind = {"preference": "ask_user_questions", "artifact_review": "request_item_verdicts"}[intent]
    body = {"kind": kind, "title": spec.get("title", ""), "summary": spec.get("context", ""),
            "resolverPolicy": spec.get("resolverPolicy", "human_only"),
            "continuationPolicy": "wake_assignee", "idempotencyKey": spec.get("idempotencyKey", "")}
    for name in ("sourceRunId", "sourceCommentId", "addresseeAgentId", "addresseeUserId"):
        if name in spec:
            body[name] = spec[name]
    if intent == "preference":
        questions = copy.deepcopy(object_list(spec.get("questions", []), "questions"))
        for question in questions:
            question.setdefault("selectionMode", "single")
            question.setdefault("required", True)
            question.setdefault("allowOther", False)
            options = object_list(question.get("options", []), "questions[].options")
            if len(concrete_options(options)) < 2:
                raise ValueError(
                    f"Question {question.get('id', '?')} : au moins 2 réponses concrètes requises (recommandée en "
                    "premier), en plus de « Autre / préciser ». Une question ouverte à option unique s'affiche "
                    "comme une décision sans choix : propose des réponses candidates ou pose-la en commentaire.")
            for option in options:
                if option.pop("recommended", False) and not RECOMMENDED.search(str(option.get("label", ""))):
                    option["label"] = str(option.get("label", "")) + RECOMMENDED_SUFFIX
            if not has_recommended_label(options):
                raise ValueError(
                    f"Question {question.get('id', '?')} : marquer la réponse recommandée (`recommended: true`, "
                    "ou libellé terminé par « (recommandée) ») pour qu'elle se voie d'un coup d'œil dans Décisions.")
            for option in options:
                if "requiresText" in option:
                    option["freeText"] = option.pop("requiresText")
                else:
                    option.setdefault("freeText", False)
            # ADR 0010 : toute question ask_user_questions offre une branche libre.
            # Le schéma natif n'en accepte qu'une ; on n'ajoute rien si elle existe.
            if not any(option.get("freeText") for option in options):
                taken = {str(option.get("id")) for option in options}
                free_id = next(
                    (candidate for candidate in ("autre", "autre_precise", "autre_libre")
                     if candidate not in taken),
                    "autre",
                )
                options.append({
                    "id": free_id,
                    "label": "Autre / préciser",
                    "description": "Champ libre ; la reprise lit la réponse dans otherText.",
                    "freeText": True,
                })
        body["payload"] = {"version": 1, "title": spec.get("title", ""),
                           "submitLabel": spec.get("submitLabel", "Envoyer mes réponses"),
                           # MON-1079 : l'attribution authorType/createdByRunId des commentaires de fin
                           # de run est flaky côté Paperclip (confirmé : deux commentaires du MÊME run
                           # reçoivent un authorType différent). True expose la carte à une expiration
                           # prématurée par le propre commentaire de clôture de l'agent qui l'a posée.
                           # Défaut False tant que le bug plateforme n'est pas corrigé ; passer
                           # supersedeOnUserComment=true dans la spec pour le réactiver explicitement.
                           "supersedeOnUserComment": bool(spec.get("supersedeOnUserComment", False)),
                           "questions": questions}
    elif intent == "artifact_review":
        items = []
        for item in object_list(spec.get("items", []), "items"):
            preview = item.get("previewMarkdown", "")
            if item.get("excerpt"):
                preview = "**Passage exact à arbitrer**\n\n" + item["excerpt"]
                if item.get("changes"):
                    preview += "\n\n**Changements proposés**\n\n" + item["changes"]
                if item.get("href"):
                    preview += "\n\n[Ouvrir le document complet](" + item["href"] + ")"
            out = {"id": item.get("id", ""), "label": item.get("label", ""), "previewMarkdown": preview}
            for name in ("description", "href", "attachmentId"):
                if name in item:
                    out[name] = item[name]
            items.append(out)
        details = spec.get("detailsMarkdown", spec.get("context", ""))
        if spec.get("recommendation"):
            details += "\n\n**Recommandation**\n\n" + spec["recommendation"]
        body["payload"] = {"version": 1, "prompt": spec.get("prompt", spec.get("title", "")),
                           "detailsMarkdown": details, "items": items,
                           "verdicts": ["approve", "reject", "defer"], "requireReasonOn": ["reject", "defer"],
                           "reasonLabel": "Précise ce qui doit être ajusté ou ce qui manque pour la reprise",
                           # MON-1079 : voir la note équivalente dans la branche preference ci-dessus.
                           "allowBulkApprove": False,
                           "supersedeOnUserComment": bool(spec.get("supersedeOnUserComment", False))}
    return body


def native_check(body, schema=SCHEMA):
    try:
        result = subprocess.run(["node", str(SCRIPT_DIR / "schema-check.mjs"), str(schema)],
                                input=encoded(body), capture_output=True, text=True, timeout=20, check=True)
        parsed = json.loads(result.stdout)
        if not isinstance(parsed.get("checked"), bool):
            raise ValueError("Invalid schema helper output")
        return parsed
    except (OSError, subprocess.SubprocessError, ValueError):
        return {"checked": False, "valid": None, "findings": [{"code": "SCHEMA_UNAVAILABLE", "path": "",
                "message": "Schéma natif indisponible ; validation non attestée."}]}


def lint(body, evidence=None, issue_id=None):
    """Quality warnings are advisory. Snapshot matching is not a live verification."""
    warnings = []

    def warn(code, path, message, heuristic=False):
        warnings.append({"code": code, "path": path, "message": message, "heuristic": heuristic})

    if not isinstance(body, dict):
        warn("NOT_OBJECT", "", "Le corps doit être un objet JSON.")
        return warnings
    if not body.get("idempotencyKey"):
        warn("IDEMPOTENCY_MISSING", "idempotencyKey", "Définir une clé stable pour éviter les cartes dupliquées.")
    if body.get("resolverPolicy") != "human_only":
        warn("HUMAN_RESOLVER", "resolverPolicy", "Si Antoine seul doit répondre, utiliser human_only ; vérifier l'intention.")
    if not body.get("summary"):
        warn("CONTEXT_MISSING", "summary", "Indiquer le contexte et la conséquence de la décision.")
    payload = body.get("payload")
    if not isinstance(payload, dict):
        warn("PAYLOAD_MISSING", "payload", "Payload absent ou non objet.")
        return warnings
    kind = body.get("kind")
    if kind == "ask_user_questions":
        questions = payload.get("questions", [])
        if not isinstance(questions, list):
            return warnings
        if len(questions) > 5:
            warn("QUESTION_LOAD", "payload.questions", "Vérifier la charge de lecture et les dépendances entre questions.")
        for i, question in enumerate(questions):
            path = f"payload.questions.{i}"
            if not isinstance(question, dict):
                continue
            prompt = question.get("prompt", "")
            if isinstance(prompt, str) and LINK.search(prompt):
                warn("PLAIN_TEXT_PROMPT", path + ".prompt", "Le questionnaire classique rend le prompt en texte brut.")
            options = question.get("options", [])
            if not isinstance(options, list):
                continue
            for j, option in enumerate(options):
                if not isinstance(option, dict):
                    continue
                text = str(option.get("label", "")) + " " + str(option.get("description", ""))
                if PRECISION.search(text) and not option.get("freeText"):
                    warn("PRECISION_WITHOUT_FIELD", f"{path}.options.{j}",
                         "Option évoquant une précision sans champ associé ; vérifier si le texte est nécessaire.", True)
            if question.get("selectionMode") == "multi" and any(isinstance(o, dict) and o.get("freeText") for o in options):
                warn("MULTI_TEXT_LIMIT", path, "Tester le parcours multi+texte ; ne pas supposer une obligation conditionnelle serveur.")
            if any(isinstance(o, dict) and o.get("freeText") for o in options):
                warn("TEXT_RESPONSE_CONTRACT", path, "Lire otherText à la reprise : la branche libre peut ne pas conserver optionIds ; obligation conditionnelle non garantie côté serveur.")
            if not any(isinstance(o, dict) and o.get("freeText") for o in options):
                warn("FREE_BRANCH_MISSING", path + ".options",
                     "ADR 0010 : chaque question ask_user_questions doit offrir une branche libre « Autre / préciser » (freeText) ; build l'ajoute automatiquement, un corps externe doit la porter.")
            if len(concrete_options(options)) < 2:
                warn("OPEN_QUESTION_AS_CHOICE", path + ".options",
                     "Moins de 2 réponses concrètes : la carte s'affiche comme une décision sans choix. Proposer 2 à 4 réponses candidates (recommandée en premier) ou poser la question en commentaire.")
            if len(concrete_options(options)) >= 2 and not has_recommended_label(options):
                warn("RECOMMENDED_NOT_IN_LABEL", path + ".options",
                     "Terminer le libellé de la réponse recommandée par « (recommandée) » : Antoine la repère et la sélectionne d'un coup d'œil ; le serveur refuse sinon les cartes d'agent.")
            text = " ".join(str(question.get(k, "")) for k in ("prompt", "helpText"))
            text += " " + " ".join(str(o.get("label", "")) for o in options if isinstance(o, dict))
            if looks_english(text):
                warn("NOT_FRENCH", path, "Carte destinée à Antoine : rédiger en français.", True)
            if not question.get("helpText"):
                warn("QUESTION_CONTEXT", path + ".helpText", "Préciser recommandation et conséquences si elles ne figurent pas déjà dans la question.")
    elif kind == "request_item_verdicts":
        required_reasons = payload.get("requireReasonOn") or []
        if "reject" not in required_reasons:
            warn("REJECT_WITHOUT_REASON", "payload.requireReasonOn", "Un retour d'ajustement doit permettre de reprendre sans deviner.")
        if "defer" in (payload.get("verdicts") or []) and "defer" not in required_reasons:
            warn("DEFER_WITHOUT_REASON", "payload.requireReasonOn", "ADR 0010 : une revue d'artefact exige un motif aussi sur `defer`, pas seulement sur `reject`.")
        items = payload.get("items", [])
        if not isinstance(items, list):
            return warnings
        for i, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            path = f"payload.items.{i}"
            preview = item.get("previewMarkdown") or ""
            href = item.get("href")
            attachment = item.get("attachmentId")
            if not preview:
                warn("PREVIEW_MISSING", path + ".previewMarkdown", "Montrer le passage exact, les changements ou l'aperçu pertinent.")
            links = LINK.findall(preview) if isinstance(preview, str) else []
            if not href and not links:
                warn("DIRECT_LINK_MISSING", path, "Fournir un lien direct vers le document complet ; un attachmentId seul ne suffit pas au contrôle.")
            for link in ([href] if isinstance(href, str) else []) + links:
                try:
                    parts = urlsplit(link)
                    unsafe = parts.scheme not in ("", "http", "https") or link.startswith("//") or parts.hostname in ("localhost", "127.0.0.1", "::1") or (not parts.scheme and not link.startswith(("/api/attachments/", "#")))
                except ValueError:
                    unsafe = True
                if unsafe:
                    warn("UNSAFE_OR_LOCAL_LINK", path, "Lien local, ambigu ou non navigable depuis le board ; reprendre le lien retourné par Paperclip.")
                if attachment and link.startswith("/api/attachments/") and link != f"/api/attachments/{attachment}/content":
                    warn("ATTACHMENT_LINK_MISMATCH", path, "Le lien ne cible pas l'attachmentId déclaré ; aucune valeur n'a été corrigée.")
            if not evidence or not issue_id or evidence.get("issueId") != issue_id:
                warn("REFERENCE_UNVERIFIED", path, "Rattachement non vérifié : fournir un snapshot de la bonne issue ou relire l'API avant envoi séparé.")
                continue
            attachments = [a for a in evidence.get("attachments", []) if isinstance(a, dict) and a.get("id") == attachment]
            products = [p for p in evidence.get("workProducts", []) if isinstance(p, dict)]
            allowed = {a.get("contentPath") for a in attachments if a.get("issueId", issue_id) == issue_id and a.get("contentPath") == f"/api/attachments/{attachment}/content"}
            allowed |= {p.get("url") for p in products if p.get("issueId", issue_id) == issue_id and p.get("url")}
            used = set(([href] if isinstance(href, str) else []) + links)
            if attachment and not attachments:
                warn("ATTACHMENT_NOT_IN_ISSUE", path, "La pièce jointe n'est pas dans le snapshot de cette issue.")
            if not used or not used.issubset(allowed):
                warn("REFERENCE_NOT_IN_SNAPSHOT", path, "Un lien ne correspond pas aux références du snapshot ; ne pas le reconstruire.")
    elif kind == "request_confirmation":
        if payload.get("rejectRequiresReason") is not True:
            warn("CONFIRMATION_REJECT_WITHOUT_REASON", "payload.rejectRequiresReason", "ADR 0010 : une confirmation conserve un motif de refus ; laisser rejectRequiresReason à true.")
    else:
        warn("QUALITY_SCOPE", "kind", "Contrôle rédactionnel dédié aux questionnaires et verdicts ; schéma natif contrôlé séparément.")
    return warnings


def report_for(body, evidence=None, issue_id=None, schema=SCHEMA):
    native = native_check(body, schema)
    return {"mode": "generate_only", "posted": False, "issueId": issue_id,
            "bodySha256": hashlib.sha256(encoded(body).encode()).hexdigest(),
            "nativeSchema": {"checked": native["checked"], "valid": native["valid"],
                             "module": str(schema),
                             "sha256": hashlib.sha256(schema.read_bytes()).hexdigest() if schema.is_file() else None},
            "warnings": native["findings"] + lint(body, evidence, issue_id),
            "limits": ["Aucun appel API, envoi ni vérification réseau.",
                       "Un snapshot n'atteste ni fraîcheur, ni accessibilité, ni vérité du passage cité.",
                       "La conformité au schéma ne valide pas la pertinence ni le rendu navigateur.",
                       "Les avertissements ne bloquent pas ; JSON et rapport restent séparés."]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "check"))
    parser.add_argument("input", help="Spécification (build) ou corps natif (check), - pour stdin")
    parser.add_argument("--output", help="JSON natif généré ; défaut stdout. Aucun fichier existant écrasé.")
    parser.add_argument("--report", help="Rapport séparé ; défaut stderr")
    parser.add_argument("--evidence", help="Snapshot local {issueId, attachments, workProducts}, jamais envoyé")
    parser.add_argument("--issue-id", help="Identifiant exact d'issue associé au snapshot")
    parser.add_argument("--schema-module", type=Path, default=SCHEMA)
    args = parser.parse_args(argv)
    try:
        source = read_json(args.input)
        body = build(source) if args.command == "build" else source
        evidence = read_json(args.evidence) if args.evidence else None
        if evidence is not None and not isinstance(evidence, dict):
            raise ValueError("Le snapshot doit être un objet JSON.")
        issue_id = args.issue_id or (source.get("issueId") if args.command == "build" else None)
        report = report_for(body, evidence, issue_id, args.schema_module)
        # Preflight all output paths before creating any file. Do not clobber inputs or reports.
        outputs = [Path(x) for x in (args.output, args.report) if x]
        if len({p.resolve() for p in outputs}) != len(outputs) or any(p.exists() or p.is_symlink() for p in outputs):
            raise ValueError("Sorties distinctes et inexistantes requises ; aucun écrasement autorisé.")
        for path in outputs:
            path.parent.mkdir(parents=True, exist_ok=True)
        if args.output:
            with Path(args.output).open("x", encoding="utf-8") as stream:
                stream.write(encoded(body))
        elif args.command == "build":
            sys.stdout.write(encoded(body))
        if args.report:
            with Path(args.report).open("x", encoding="utf-8") as stream:
                stream.write(encoded(report))
        else:
            (sys.stdout if args.command == "check" else sys.stderr).write(encoded(report))
        return 0  # Advisory only, including native mismatches: inspect nativeSchema.valid.
    except (OSError, ValueError, TypeError, KeyError) as exc:
        print(f"INPUT_OUTPUT_ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
