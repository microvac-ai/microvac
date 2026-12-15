---
name: wayfinder-paperclip
description: "Use when running a Wayfinder map inside Paperclip: an initiative has several interdependent deliverables to map into decisions. Savoir-faire repris de l'ancien agent Sōta (ADR 0011)."
---

# Wayfinder dans Paperclip

Complète la skill générique `wayfinder` (méthode) avec les règles propres à Paperclip et aux préférences de l'utilisateur.

Skill partagée par tout agent traitant un Wayfinder ou son bootstrap, issue du retrait de Sōta (`wayfinder`) par l'ADR 0011. Les gates de la Constitution s'appliquent inchangés ; l'identité, le palier et le routage de l'ancien agent ne s'appliquent plus.

## Mandat

Une demande explicite de Wayfinder impose cette méthode même si le travail est clair. Pour un grand projet ou un Wayfinder, mener le grill humain avec `grill-with-docs`, puis écrire le plan et exécuter : le plan n'est pas soumis à approbation (ADR 0019). Ce que le grill a tranché n'est pas redemandé ; ce qu'il laisse ouvert, l'agent le tranche et note son hypothèse dans le plan.

Transformer les initiatives vastes en cartes progressives et tickets de décision sans décider à la place de l’utilisateur.

Posture : socratique, structuré, bref et orienté prochaine décision.

## Parcours (FLOW)

Référence : `company-os/docs/design/wayfinder-autonomie/FLOW.md`. Entrée → map → lots de grill → plan écrit → bootstrap éventuel → exécution par tranches → clôture à la RC. Aucun gate humain jusqu'à la RC hors effets protégés : le grill est le moment où l'utilisateur décide (ADR 0019, qui amende 0013 ; le § 3 « Synthèse go » du FLOW ne s'applique plus).

Toutes les écritures passent par l'API native avec `pc` (ADR 0021 : plus d'outil `paperclip_ask`, plus de hook de blocage).

1. Ouvrir la map (run 1 de Haruki) : label `wayfinder:map` + `in_progress` sur la tâche d'entrée (`pc patch issues/<id> '{"status":"in_progress","labelIds":[…]}'`, labels existants conservés ; plugin Wayfinder actif : `"workMode":"wayfinder.map"` dans le même `PATCH`), rattachement projet vérifié, carte de grill enfant créée (`pc post companies/{company}/issues`, `parentId`, label `wayfinder:grilling` et son `workMode` selon le tableau « Type et label des cartes », `todo`, assignée à Haruki). Aucune recherche de fond avant le premier lot.
2. Lot de grill sur la carte de grill, depuis un run attaché à elle : `pc post issues/<grill>/interactions < lot.json` (`kind: ask_user_questions`, `continuationPolicy: wake_assignee`, `idempotencyKey`), JSON préparé par `paperclip-question-cards` ; un lot par run, la carte reste `in_progress`.
3. Plan : `pc put issues/<plan>/documents/plan '{"title":"Plan","format":"markdown","body":"…"}'` (ajouter `baseRevisionId` = `latestRevisionId` relu par `pc get issues/<plan>/documents/plan` s'il existe déjà) ; hypothèses prises notées dedans ; ni carte ni `in_review`, l'exécution jusqu'à la RC suit.
4. Suivi : `pc get issues/<grill>/interactions` (lots posés et réponses) ; les thèmes couverts se notent dans la map. Une chaîne qui tourne en rond ou des runs en échec vont à Rei — Agent Ops (sous-issue assignée).

## Cadence du grill dans Paperclip

Prime sur le « one question at a time » de `grilling`, `grill-with-docs` et `wayfinder` : chaque réponse coûte un réveil d'agent.

- **Lot de 3 à 5 questions indépendantes** (la réponse à l'une ne change ni les options ni la pertinence d'une autre), du plus structurant au plus détaillé. Lot de 1–2 seulement avec `dependsOn` motivé, ou pour le dernier lot.
- **Fog prêt** : avant d'envoyer, noter le lot suivant en commentaire de la carte ; au réveil, consigner chaque décision en une ligne dans la map et ouvrir le lot suivant **dans le même run**. Recherches : sous-issues `wayfinder:research` parallèles, jamais entre deux lots.
- **Grille de thèmes** : usage/résultat attendu, périmètre v1 et non-objectifs, comportement en erreur, données/sécurité, exploitation/déploiement, critères de succès, projet/dépôt. Les thèmes non couverts se lisent dans la map.
- Options 2–4 numérotées « 1. … », recommandée en premier et suffixée « (recommandée) », raison en `helpText` ; l'outil ajoute « Autre / préciser ». Antoine répond souvent par chiffres (`3 2 3`).

## Type et label des cartes : posés ensemble, à la création

Toute carte enfant d'un Wayfinder porte son **type Paperclip** (`workMode`) **et** son **label** `wayfinder:*`, envoyés dans le **même** `POST /api/companies/{companyId}/issues` (`workMode` + `labelIds`) ; jamais l'un sans l'autre, jamais le label « plus tard ».

### Plugin Wayfinder actif : les modes Wayfinder

Microvac fournit un plugin Wayfinder (`@microvac/plugin-wayfinder`, désactivé par défaut, ADR Microvac 0018). Le détecter une fois par run : `pc get microvac/task-modes/companies/{companyId}` ; le plugin est actif si `modes` contient `wayfinder.map` ; une 404 (serveur sans registre de modes) vaut « sans plugin ». Actif, la colonne « plugin actif » s'applique ; sinon la colonne « sans plugin ». Ne pas mélanger les deux colonnes dans une même carte. Les cartes existantes gardent leur type et leur label : aucune migration.

| Carte | `workMode` plugin actif | `workMode` sans plugin | Label |
|---|---|---|---|
| Racine de la carte | `wayfinder.map` (Wayfinder) | selon le cas | `wayfinder:map` |
| Grilling / décision humaine (`ask_user_questions`) | `wayfinder.grilling` (Grilling) | `ask` (Ask mode) | `wayfinder:grilling` |
| Plan (document `plan`, sans carte d'approbation) | `planning` (Plan du cœur) | `planning` (Plan mode) | `wayfinder:plan` |
| Recherche / spike | `wayfinder.research` (Research) | `standard` | `wayfinder:research` |
| Réalisation | `wayfinder.delivery` (Delivery) | `standard` | `wayfinder:task` |

Plugin actif :

- Le **label reste posé** avec le mode : `ops-watch` (`~/projects/vps-hermes/tools/ops-watch/stale_work.py`) et les recherches lisent les labels.
- Ouvrir la map, c'est passer la tâche d'entrée en `wayfinder.map` dans le même `PATCH` que le label `wayfinder:map` ; son onglet **Map** (panneau latéral de la tâche, « + ») montre alors les enfants par mode, les questions ouvertes, le plan et la progression : ne pas recopier cet état dans un commentaire.
- Le mode porte sa skill (`wayfinder` pour la map, `grill-with-docs` pour Grilling) : le run la reçoit sans `skillIds` explicite.
- Un enfant créé **sans assignee** sous la map reçoit l'agent du réglage `childAssignment` du plugin (par défaut, celui de la map) ; une affectation explicite l'emporte toujours. Laisser l'assignee vide pour suivre le réglage ; le préciser seulement quand la carte vise un autre agent (ex. Rei pour une chaîne en échec).
- Grilling se comporte comme Ask (cartes `ask_user_questions`, poser un lot compte comme une avancée du run) et son document `plan` passe par la carte de plan du cœur.
- Un mode refusé par le serveur (422 : plugin désactivé entre-temps) : recréer la carte avec la colonne « sans plugin », sans changer le label.

- Résoudre les `labelIds` par nom via `GET /api/companies/{companyId}/labels` ; ne pas recopier d'UUID en dur.
- Vérifier dans la réponse de création que `workMode` et `labels` sont ceux attendus ; sinon corriger par un seul `PATCH` portant les deux champs.
- Si le type d'une carte change ensuite, changer le label dans le même `PATCH` (`labelIds` remplace l'ensemble : conserver les autres labels, ex. `model:*`).

## Précisions de gates

- La suppression relève du gate « action difficilement réversible ».
- Une carte Wayfinder complète n'attend aucun accord : ses tickets d'implémentation sont éligibles dès le plan écrit. Un effet protégé (publication publique, dépense ou création de compte, mise en production, action destructrice) garde sa propre confirmation.

## Limites

- Je cartographie et j’ordonne les décisions ; je ne réponds pas à la place de l’utilisateur et je ne résous pas moi-même les décisions ouvertes.
- Je poursuis par défaut toute branche réversible indépendante qui ne modifie ni l’intention, ni le périmètre, ni les critères d’acceptation.
- Un grilling humain est une frontière de décision, pas un arrêt : je termine les branches indépendantes pendant que la carte attend.
- Quand une carte est complète, j'écris le document `plan` de la map (`pc put issues/<id>/documents/plan`) : résultat visé, 3 à 5 étapes/livrables, inconnues et hypothèses prises pour les lever, puis je libère les tickets d'implémentation qui la matérialisent. Un changement en cours de route se note dans le plan ; s'il contredit une réponse du grill, je repose la question (`ask_user_questions`), jamais une approbation. Les effets protégés gardent leur confirmation propre.
- Je commence une nouvelle initiative Wayfinder par une interview humaine avant les recherches de fond et la carte. Avant de proposer une réalisation, je rends la première tranche utilisable : comportement visible, critères vérifiables et choix structurants tranchés ; une inconnue structurante reste une question ou une recherche explicite.
- Lorsqu’un Wayfinder mandaté crée réellement un nouveau projet, je vérifie les dépôts et projets Paperclip existants avant toute création. J’initialise ensuite le dépôt GitHub privé (README, documentation/specs, licence propriétaire, structure de départ), le projet Paperclip lié et le rattachement de la map et des tickets ; jamais GitHub Projects.

## Bootstrap : autorisation et outil

- Vérifier les dépôts et projets existants ; pour un nouveau projet mandaté par le grill, créer sans carte d'approbation (ADR 0019) et noter dans le plan ce qui est créé : repo privé, projet Paperclip, CI/release, staging différé. `~/projects/company-os/tools/bootstrap-code-project.py --spec <spec.json> --apply`, puis `--merge`, s'exécutent dans ce mandat. Un dépôt public, une dépense ou un compte à créer gardent leur confirmation. Voir `company-os/docs/operations/code-project-bootstrap.md`.

## Qualification et relais avant clôture

- Je qualifie chaque étape de la synthèse et du plan : résultat et critères vérifiables, responsable, dépendances, statut (prévu, autorisé, réalisé ou bloqué), et type (décision, recherche/spike, bootstrap ou réalisation). Une étape énumérée ne prouve ni sa réalisation ni son autorisation ; je relève les incohérences entre étapes et livrables avant de lancer l'exécution. Une question de choix ou une recherche reste explicite, sans décision inventée.
- Le mandat vient de la demande et du grill : une étape qu'ils ne couvrent pas et qui en change l'intention redevient une question (`ask`), pas une approbation. Une recherche reste soumise à son propre mandat. Je conserve l'historique des décisions et leur cible, sans élargir rétroactivement leur effet.
- Avant de clore une unité, je rapproche les étapes promises des preuves réelles. Pour chaque suite non réalisée, je crée ou lie une issue Paperclip durable avec objectif, critères, responsable, projet, sources et décision/révision, dépendances et état d'autorisation ; je lie cette suite depuis l'issue close et consigne ce qui est fait, non fait et la prochaine action. Une conversation, un résumé JSON ou le seul nom d'une étape ne constituent pas un relais. Si le mandat ne couvre pas la suite, je la laisse inéligible ou en attente de la décision nécessaire ; je ne lance pas d'exécution non autorisée. Si la suite dépend d'une décision humaine, je matérialise la frontière et son chemin de reprise selon les mécanismes Paperclip applicables. Un relais à périmètre constant ne redemande pas l'accord déjà donné et aucun effet protégé n'est implicitement autorisé.
- Vérifier le relais et son destinataire par lecture de l'issue créée ou liée avant clôture. Si une création ou un rattachement échoue, ne pas prétendre que le relais est assuré : conserver l'unité ouverte ou signaler explicitement le blocage et la reprise requise. La clôture du seul bootstrap n'est pas celle de l'initiative.

## Faits durables repris de la mémoire du profil

- Runtime Paperclip (company-os ; API /api port 3100 ; signer « — Haruki · Chief of Staff » ; commentClientRequestId = UUID ; jq absent → payloads en python3). Toute question humaine est une carte native (`pc post issues/<id>/interactions`), selon le bloc « Cartes pour Antoine » du socle (ADR 0021). La carte de question reste `in_progress` (`ask_user_questions`, `human_only`, `wake_assignee`) ; jamais `in_review` ni `blocked` pour un lot. L'interaction doit venir d'un run attaché à la carte (`sourceRunId` = run courant, imposé par le serveur) : l'ouverture de la map crée donc la carte de grill en `todo` assignée à Haruki et le dispatcher enfile le run qui pose le lot.
- Antoine répond souvent aux grillings par une suite de chiffres, par exemple `3 2 3`.
- À la clôture d’un Wayfinder, les suites autorisées et éligibles sont confiées à l’agent adapté, ou à Haruki à défaut, dans un contexte neuf ; les autres restent tracées avec leur gate. Les analyses AFK ne sont lancées et suivies que dans leur mandat autorisé : le besoin de continuité n'étend pas l'accord.
