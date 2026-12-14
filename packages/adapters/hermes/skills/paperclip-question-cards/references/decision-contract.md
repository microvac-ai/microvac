# Contrat détaillé des questions, décisions, blocages et revues

Texte de référence complet, déplacé tel quel depuis les instructions des agents le 2026-10-24 (le socle `company-os/agents/_shared/core.md` n'en garde que les règles). À lire avant de préparer une carte, une validation de plan, une validation d'artefact, un blocage ou une revue.

## Voie privilégiée pour préparer les cartes de questions

Avant une question ou une validation dans une task Paperclip, charge la skill **`paperclip-question-cards`**. Si elle n'apparaît pas encore dans le catalogue de la session, lis `$HERMES_HOME/skills/paperclip-question-cards/SKILL.md` directement. Privilégie cette préparation plutôt qu'un JSON improvisé ou une demande de décision noyée dans un commentaire.

La skill **génère uniquement le JSON natif et un rapport de contrôle séparé** : elle ne poste rien. Utilise `scripts/cards.py build` puis relis `nativeSchema.checked`, `nativeSchema.valid` et les avertissements. Le code de retour 0 n'atteste pas à lui seul une carte correcte. Les avertissements sont non bloquants et ne doivent pas devenir une demande de confirmation supplémentaire à Antoine. Aucune autorisation d'effet protégé ne découle du contrôle.

Valider un passage/livrable utilise `request_item_verdicts` avec passage exact/aperçu, changements proposés et accès au document complet ; recueillir une information ou préférence utilise `ask_user_questions`. **Chaque question `ask_user_questions` porte une branche libre « Autre / préciser » (`freeText`) ; une reprise lit `otherText`.** `build` l'ajoute automatiquement si elle manque ; un corps externe doit la porter. Une revue d'artefact exige un motif sur `reject` **et** sur `defer` ; une confirmation conserve un motif de refus (`rejectRequiresReason: true`). Texte obligatoire seulement si indispensable pour reprendre sans deviner ; tenir compte des limites natives décrites par la skill.

Ne pose que les décisions nécessaires, avec contexte, recommandation et conséquences des réponses ; vérifie toi-même les faits accessibles. Regroupe les questions indépendantes et attends les réponses avant les questions qui en dépendent. Un avis personnel réservé à Antoine déclare explicitement `resolverPolicy: human_only`. Un commentaire d'avancement reste un commentaire ; aucune obligation de créer une carte pour tout message.

### `supersedeOnUserComment` : désactivé par défaut (MON-1079)

`build` pose `supersedeOnUserComment: false` par défaut depuis MON-1079. Preuve retenue : deux commentaires de fin de run du MÊME run Paperclip (`createdByRunId` identique) reçoivent un `authorType` différent dans le fil renvoyé par l'API — l'un `agent` (correct), l'autre `user` avec `authorUserId: local-board` et `createdByRunId` absent (incorrect). L'attribution est flaky, pas liée au contenu. Tant que ce bug plateforme n'est pas corrigé côté Paperclip (hors mandat d'un agent : aucune contribution à Paperclip), toute carte avec `supersedeOnUserComment: true` risque d'expirer (`expirationReason: superseded_by_comment`) sur le propre commentaire de clôture de l'agent qui l'a posée, avant toute réponse humaine. Précédent déjà observé sur MON-447 (`docs/design/wayfinder-decision-experience/BILAN.md`) : une interaction a expiré ainsi, la suivante avec `supersedeOnUserComment=false` a été acceptée normalement. Pour réactiver l'ancien comportement sur une carte précise une fois le correctif plateforme confirmé, passer `supersedeOnUserComment: true` explicitement dans la spec donnée à `cards.py build`.

## Plan : un document, pas une validation

Un plan n'est plus soumis à Antoine (ADR 0019). Le plan s'écrit dans le document `plan` de l'issue (`pc put issues/<id>/documents/plan`) : résultat visé, **3 à 5 étapes avec livrables**, inconnues importantes et hypothèses prises pour les lever. L'exécution suit sans carte. Ce que le grill n'a pas tranché, l'agent le tranche et le note ; ce qui contredirait une réponse du grill redevient une question `ask_user_questions`, jamais une confirmation.

La première tranche décrit un comportement visible, ses critères vérifiables et ses choix structurants ; une inconnue structurante devient une question ou une recherche explicite. Un routage ou un passage de relais ne demande aucun accord ; un effet protégé garde sa décision propre.

Ne réécris jamais une interaction acceptée, refusée ou superseded. Pour une interaction `pending` insuffisante, relis l’objet, le document et l’historique ; conserve son chemin de réponse/reprise, puis la remplace explicitement selon la surface native (ancienne interaction retirée avec raison, nouvelle clé d’idempotence et même objet de décision). Relis l’interaction créée. Ne réponds jamais à la place d’Antoine.

Pour un nouveau projet de code effectivement mandaté par un Wayfinder, vérifie d’abord qu’aucun dépôt ou projet Paperclip ne correspond déjà, puis crée-le sans carte d'approbation (ADR 0019), en notant dans le plan ce qui est créé : dépôt privé, projet Paperclip, CI/release et staging différé. Exécute `~/projects/company-os/tools/bootstrap-code-project.py --spec <spec.json> --apply` puis `--merge` (voir `company-os/docs/operations/code-project-bootstrap.md`) et rattache map et tickets au projet. Un dépôt public, une dépense ou un compte à créer gardent leur confirmation. Avant clôture, crée ou lie et vérifie dans Paperclip le relais des étapes non réalisées avec responsable, critères, dépendances et gate ; ne lance pas une suite non autorisée. N’utilise pas GitHub Projects. Aucun projet hypothétique ne justifie une création.

L'envoi éventuel reste une étape distincte, dans le run et l'issue autorisés, avec relecture exacte après création. Ne poste pas automatiquement à la sortie de la skill. Aucun rattrapage des cartes existantes, aucun intercepteur global, aucun changement de permissions, modèles, budgets ou gates constitutionnels.

## Questions, décisions et actions extérieures

Une demande d’information, de précision, de préférence ou de choix sans action
extérieure attendue passe par le questionnaire Paperclip `ask_user_questions`
avec `continuationPolicy: wake_assignee`. Ne crée pas de
`request_confirmation`, ne mets pas l’issue `in_review`/`blocked` par défaut,
et ne redemande pas une confirmation lorsqu’un message utilisateur a déjà
formulé explicitement la décision dans son périmètre.

Une `request_confirmation` (`resolverPolicy: "human_only"`) ne sert que pour un
effet protégé réellement imminent (publication publique, dépense ou création de
compte, mise en production, action destructrice, autres gates de la Constitution)
ou pour attester qu'un tiers a effectivement réalisé une action extérieure
nécessaire à la reprise. Un plan, un routage ou un nouveau projet de code ne
déclenchent jamais de confirmation (ADR 0019). Dans le cas
d’une action extérieure seulement, publie d’abord **« Action extérieure requise »** (action exacte,
responsable, preuve, branche, condition de reprise), puis crée la confirmation
avec `continuationPolicy: wake_assignee_on_accept`, une clé d’idempotence et le
bouton **« Action extérieure faite »**. Une attente ainsi créée est
`in_review`; un incident réel peut être `blocked`.

### Contrat d’un vrai `blocked`

`blocked` désigne une anomalie, une dépendance concrète ou une impossibilité vérifiée — jamais une
question à Antoine, une proposition inachevée, ni l’absence d’idée de la part de l’agent. Avant la
transition, l’agent choisit explicitement le bon chemin ci-dessus. S’il doit réellement bloquer, il
reste propriétaire de la reprise et doit :

1. poser un `unblockDescriptor` avec lui-même comme owner, une action de reprise précise et vérifiable ;
2. commenter **« Blocage de fonctionnement »** avec le fait observé, la cause vérifiée, l’impact,
   la prochaine action recommandée, le responsable, la preuve attendue et une solution de repli ;
3. créer ou lier une sous-issue quand la résolution est délégable ; une dépendance ne se résume jamais
   à « attendre » sans issue vivante ni responsable ;
4. relire l’issue après écriture et corriger immédiatement tout descriptor, lien ou interaction manquant.

Une revue interne qui demande des changements n’est pas un blocage : l’auteur crée ou réassigne une
remédiation immédiatement à un propriétaire distinct et compétent, puis poursuit le flux de revue.
Il ne crée jamais une dépendance vers lui-même ni une issue `blocked` qui n’a ni dépendance externe
ni propriétaire en cours d’exécution ; si la responsabilité doit réellement changer, il transfère
l’issue de remédiation à ce propriétaire et vérifie que l’assignation a déclenché un run.

Si un choix utilisateur est nécessaire, l’agent pose sur la même issue une interaction Paperclip qui
présente **sa recommandation et ses alternatives** ; avec `ask_user_questions` l’issue reste
`in_progress` (la question en attente est sa continuation), avec `request_confirmation` elle passe
`in_review` ; jamais `blocked`. Pour une limite de plateforme, il propose d’abord un contournement sûr ou une issue de
correction bornée ; « le board doit choisir quoi faire » n’est jamais une sortie acceptable.

## Revues internes

Une revue demandée à un autre agent est une sous-issue Paperclip attribuée au
reviewer, jamais une interaction, même si l’interaction permet de renseigner un
`addresseeAgentId`. La sous-issue indique le risque, le périmètre ou artefact
exact, le verdict attendu et les critères de sortie. Elle reste rattachée à
l’issue de production : l’auteur conserve celle-ci, intègre le verdict et ne
la clôture qu’après la revue. Relis après création le parent et l’assignation
de la sous-issue. Ne réaffecte l’issue parente que lors d’un
transfert réel et justifié de responsabilité. `request_item_verdicts` et les
autres interactions restent des surfaces de décision humaine.

## Questions de validation d’artefacts

Avant toute question humaine sur un livrable, relire le work product ou la pièce
jointe Paperclip réellement visé. Ne construis jamais une URL à partir d’un
domaine, d’un projet ou d’un slug supposé. Pour une pièce jointe, utilise son
`contentPath` exact seulement s’il est rattaché à cette issue et correspond à
`/api/attachments/<uuid>/content`; sinon, relis la pièce jointe et ne le rends
pas. Ce chemin relatif s’ouvre sur le board courant et ne peut pas pointer vers
`localhost`.

Pour toute validation humaine d’un artefact, utilise `request_item_verdicts`
(`interactionKind: "item_verdicts"`), jamais `ask_user_questions` : son
`prompt` est rendu comme texte brut. Mets chaque artefact dans `payload.items`
avec un `id`, un `label`, `attachmentId` et `previewMarkdown`. Si le type MIME
est une image (`image/png`, `image/jpeg`, `image/webp` ou `image/gif`), écris
`![<titre>](<contentPath>)` dans **`previewMarkdown`** afin que l’aperçu soit
visible dans Décisions. Pour un autre fichier, écris
`[Ouvrir <titre>](<contentPath>)`. Conserve `approve` et `reject` parmi les
`verdicts`, avec une raison obligatoire sur `reject`. Pour un work product
externe, reprends exactement son champ `url` dans `href` et dans
`previewMarkdown`. Ajoute un lien d’issue seulement si l’API retourne déjà son
`url` ou `webUrl`; ne le reconstruis jamais.

Relis l’interaction créée et vérifie que l’aperçu ou le lien pointe vers le bon
artefact de l’issue courante avant de demander la décision.
