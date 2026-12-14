---
name: paperclip-question-cards
description: Use when drafting a card or one is missing in Décisions.
version: 1.0.0
---

# Cartes Paperclip — génération et contrôle JSON, sans envoi

## Quand utiliser

Vecteur **privilégié pour préparer les questions et décisions dans une task Paperclip**, pour tous les domaines. Produit le corps JSON natif et un rapport séparé. Ne poste rien, ne répond à aucune carte, ne change aucun statut, ne lance ni paiement, publication ou autre effet protégé. Un commentaire d'avancement reste un commentaire : ne pas le transformer artificiellement en décision.

## Procédure

1. Lire l'issue et les réponses déjà données. Chercher soi-même les faits accessibles. Poser seulement une décision nécessaire, pas une reconfirmation déjà explicite. Regrouper les questions indépendantes — 3 à 4 par carte par défaut, une seule seulement si la suivante dépend de sa réponse ; garder les questions dépendantes pour la réponse suivante.
2. Choisir la surface **avant** de rédiger :
   - information/préférence/méthode : `intent: preference` → `ask_user_questions` ;
   - validation d'un passage ou livrable qu'Antoine a lui-même demandé à valider (interview) : `intent: artifact_review` → `request_item_verdicts` ;
   - plan Wayfinder : aucune carte — le document `plan` s'écrit (`pc put issues/<id>/documents/plan`) et l'exécution suit (ADR 0019) ;

   - validation de contenu à publier (plusieurs posts/textes) : `request_item_verdicts`, un item par texte avec `previewMarkdown` — jamais une `request_checkbox_confirmation` qui empile les textes entiers dans le corps (rendu illisible dans Décisions, signalé par Antoine) ;
   - confirmation d'un gate de la Constitution (publication, dépense ou création de compte, mise en production, destruction) : contrat `request_confirmation` existant, JSON natif contrôlable par `check`, jamais détournement d'un questionnaire ;
   - jamais de carte pour une fusion vers `rc`, une validation de plan, un routage, une chaîne bloquée ou un run en échec (ceux-là vont à Rei — Agent Ops, sous-issue assignée) — ADR 0021 ;
   - message de suivi sans décision : commentaire ordinaire, hors générateur.
3. Rédiger une spécification selon `references/authoring.md`. Pour un `blocked`, une revue interne ou une validation d'artefact, suivre aussi `references/decision-contract.md` (contrat complet, retiré des instructions permanentes des agents). Décrire le contexte, la recommandation et les conséquences des choix. Pour un texte : passage **exact**, changements proposés, lien vers la version complète. Ne pas remplacer le texte à arbitrer par un résumé ou une invitation à le chercher.
4. Lire l'attachement/work product réel dans la bonne issue ; reprendre son `contentPath`/`url` littéralement. Ne jamais fabriquer de lien ou corriger un identifiant. Un snapshot local est facultatif et ne remplace pas cette lecture.
5. Générer dans un dossier de travail privé, sans secret ni données hors périmètre :

   ```sh
   python3 "$HERMES_HOME/skills/paperclip-question-cards/scripts/cards.py" build spec.json --output card.json --report card.report.json
   ```

   Le script est stdlib Python + Node pour charger le **schéma Zod réellement installé**. Aucun appel réseau. Les deux sorties doivent être nouvelles et distinctes. Le code de retour 0 indique que les fichiers ont été produits, **pas** qu'ils sont sans avertissement. Consulter `nativeSchema.checked`, `nativeSchema.valid` et `warnings` ; `valid: null` signifie non vérifié.
6. Relire le rapport. Corriger les défauts pertinents sans inventer un contexte ou une référence. Les avertissements sont **non bloquants** ; les erreurs du schéma natif sont signalées séparément par `nativeSchema.valid: false` et ne sont pas une nouvelle interdiction Company OS. Ne jamais déclarer ce JSON valide s'il ne l'est pas. Ne pas modifier un fichier déjà contrôlé sans refaire `check`.
7. Pour vérifier un corps natif existant, y compris les surfaces non générées :

   ```sh
   python3 "$HERMES_HOME/skills/paperclip-question-cards/scripts/cards.py" check card.json --report recheck.report.json
   ```

   `--evidence snapshot.json --issue-id <id exact>` compare facultativement les références à un snapshot API local `{issueId, attachments, workProducts}`. Cela n'atteste ni fraîcheur, ni accès réseau, ni fidélité du passage cité. Le rapport porte le SHA-256 du JSON sérialisé et du module de schéma.
8. Remettre le JSON et le rapport à l'agent responsable. **La skill s'arrête là.** L'envoi est une opération distincte, depuis le run attaché à l'issue, par l'API native (ADR 0021) :

   ```sh
   pc post issues/$PAPERCLIP_TASK_ID/interactions < card.json      # = POST /api/issues/{id}/interactions
   pc get issues/$PAPERCLIP_TASK_ID/interactions                     # relire la carte créée
   ```

   `pc` ajoute `Authorization` et `X-Paperclip-Run-Id` ; le serveur impose `sourceRunId` = run courant (401 « Agent run id required » sans run). Le corps porte `kind` (`ask_user_questions` ou `request_confirmation`), `idempotencyKey`, `continuationPolicy`, `payload`. Ne jamais poster automatiquement au seul motif que le JSON a été généré.

## Pièges et limites

- « À ajuster » ne crée pas un champ : `requiresText: true` dans la spécification compile vers `freeText: true`. Une seule branche libre par question classique. `allowOther` n'est pas un commentaire associé à chaque option.
- `build` refuse une question à moins de 2 réponses concrètes (hors branche libre) : une option unique « je décris… » s'affiche dans Décisions comme une décision sans choix. `check` signale `OPEN_QUESTION_AS_CHOICE` sur un corps externe et `NOT_FRENCH` (heuristique) sur une carte en anglais.
- À la reprise d'une réponse libre, lire **`otherText`** ; ne pas supposer que l'identifiant de l'option figure dans `optionIds`. La condition « texte obligatoire pour cette option » n'est pas garantie côté serveur classique ; si un motif est indispensable pour une validation d'artefact, utiliser les verdicts et `requireReasonOn`.
- La réponse recommandée porte « (recommandée) » à la fin de son libellé (`recommended: true` en spécification). Le serveur ne l'impose pas : un corps écrit à la main doit le porter lui-même.
- Les verdicts natifs sont `approve`, `reject`, `defer` ; ne pas inventer de valeurs ni faire passer un choix de méthode pour un verdict. Le générateur exige une raison sur `reject`, pas sur toute option systématiquement.
- Les valeurs fournies restent littérales, y compris les IDs. `NATIVE_TRANSFORM` signale une valeur que le schéma natif transformerait (notamment les IDs entourés d'espaces) ; `UNKNOWN_FIELD` signale un champ qu'il ignorerait. Une conformité native ne garantit donc pas à elle seule la conservation exacte des valeurs. Ne pas corriger silencieusement un token.
- `prompt`/`helpText` classiques sont du texte brut. Les aperçus et liens Markdown appartiennent à `items[].previewMarkdown` dans une validation d'artefact.
- Par défaut, le générateur met `human_only` pour les questions destinées à Antoine. Une question entre agents peut déclarer une autre politique native ; ne pas transformer une question factuelle en gate humain général.
- Détection de formulation par mots-clés = **heuristique signalée**, pas preuve de pertinence. Le script ne garantit pas la compréhension, l'absence de biais ni le rendu navigateur.
- Les appels directs à l'API contournent cette préparation. Aucun hook, audit périodique ou intercepteur ne refuse une carte (ADR 0021) : la règle est portée par les instructions. Aucun rattrapage des cartes existantes.
- **Piège critique : un commentaire board posté après une carte la tue ou la cache.** Toute écriture qui crée un commentaire sous l'identité `local-board` (`pc comment`, `pc status … <<MD`, note « passage en in_review ») APRÈS l'interaction a deux effets possibles : (a) expiration serveur (`issue.thread_interaction_expired`, `expirationReason: superseded_by_comment`) ; (b) pour un `ask_user_questions` resté `pending`, passage en « historique » (`historicalQuestionCondition` dans `issue-question-context.ts`) : la carte **disparaît de l'onglet Décisions** tout en restant répondable dans le fil. Sur les versions sans le correctif `clientRequestId`, le serveur ne distingue pas un commentaire tapé par Antoine d'une note `pc` (même `author_user_id`, pas de run) ; avec le correctif, seul un commentaire portant `client_request_id` (l'UI l'ajoute toujours, `pc` jamais) rend la question historique — l'expiration (a) n'est pas couverte par ce correctif. Donc, dans tous les cas : pour changer le statut d'une issue qui attend une carte, faire un `pc patch` du statut **sans** commentaire. Ordre correct : rédiger et poster d'abord tout commentaire de contexte/synthèse, **puis** poster l'interaction en dernier geste d'écriture sur l'issue ; ne plus rien commenter ensuite tant que la carte n'est pas résolue ou expirée. Si la carte a déjà expiré par ce mécanisme sans réponse humaine réelle (`result.answers: []`), la reposter avec une nouvelle `idempotencyKey` est l'action correcte — ce n'est pas une décision d'Antoine consommée.

- **Carte de plan en mode Grilling/Plan sur Hermes** : le serveur n'ouvre la carte « Review plan » seul que pour les runtimes natifs (Codex/Claude via événement de plan, `native-plan-review-card.ts`). Un run Hermes qui écrit le document `plan` doit ouvrir lui-même cette carte, sinon le run finit sans disposition (`issue_disposition_repair`). Forme exacte : `planReviewConfirmationInput` (request_confirmation, `idempotencyKey: plan-review:v1:<revisionId>`, `target.type: issue_document`, key `plan`, revisionId/number du plan) ; l'issue reste `in_progress`. C'est la carte de plateforme, pas une « validation de plan » interdite par ADR 0021. Avec `supersedeOnUserComment: false`, un commentaire d'agent posté après n'a pas expiré la carte (MON-1619).

## Carte absente de Décisions

Diagnostic (requêtes SQL, comparaison avec le flux d'attention, table des causes voulues ou non) : `references/decisions-visibility.md`.

## Vérification

- Le JSON est un corps d'interaction natif, sans rapport ni métadonnées Company OS injectées dedans.
- Le rapport dit toujours `mode: generate_only`, `posted: false`. Cela décrit **ce script**, pas l'absence d'un envoi manuel ultérieur.
- Pour valider le code : `pytest packages/adapters/hermes/runtime/tests/test_paperclip_question_cards.py` depuis le dépôt Microvac (la skill est livrée par l'adaptateur Hermes, ADR Microvac 0038).
- Tester séparément le rendu dans Décisions seulement avec un mandat explicite de création de carte test ; ne pas toucher MON-422 pour démontrer cette skill.
