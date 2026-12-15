# Spécification d'auteur v1

Aucun des exemples ci-dessous n'est une carte déjà créée. Ne pas inventer un ID d'attachement pour les rendre « réels ».

Champs communs : `intent` (`preference` ou `artifact_review`), `title`, `context` (max. 1000 caractères natifs), `idempotencyKey` stable et propre à la question/version, `issueId` exact facultatif (rapport seulement). `resolverPolicy` vaut explicitement `human_only` sauf autre besoin légitime déclaré. `sourceRunId`, `sourceCommentId`, `addresseeAgentId` et `addresseeUserId` sont repris seulement si fournis. Ne jamais inscrire un token dans ces fichiers.

## Préférence

```json
{
  "intent": "preference",
  "title": "Exemple local : niveau de détail",
  "context": "Test sans envoi. Le choix règle seulement la longueur du prochain compte rendu.",
  "idempotencyKey": "local-demo-detail-v1",
  "questions": [{
    "id": "detail",
    "prompt": "Quel niveau de détail souhaites-tu pour ce compte rendu ?",
    "helpText": "Je recommande une synthèse courte ; le détail reste disponible sur demande.",
    "selectionMode": "single",
    "required": true,
    "allowOther": false,
    "options": [
      {"id": "short", "label": "Synthèse courte", "recommended": true, "description": "Décisions et points d'attention seulement."},
      {"id": "full", "label": "Compte rendu détaillé", "description": "Inclure le raisonnement et les preuves."},
      {"id": "custom", "label": "Autre format, je précise", "requiresText": true}
    ]
  }]
}
```

`requiresText` est une aide d'auteur ; il devient `freeText` dans le JSON natif, sans être envoyé. Aucun identifiant n'est normalisé. **Réponse recommandée :** `"recommended": true` sur l'option ; `build` le retire (champ non natif) et suffixe son libellé par « (recommandée) », seule réécriture de libellé, pour qu'Antoine la voie et la sélectionne d'un coup d'œil. Sans réponse marquée, `build` refuse la question, `check` signale `RECOMMENDED_NOT_IN_LABEL` ; le serveur Paperclip installé ne l'impose pas, un corps écrit à la main doit donc porter le suffixe lui-même. La raison de la recommandation reste dans `helpText`. Un texte libre n'est pas arbitrairement attachable à chaque option : une seule branche libre par question.

**Branche libre systématique (ADR 0010).** Toute question classique doit offrir une option « Autre / préciser » avec texte libre ; une reprise lit `otherText`. `build` ajoute cette branche (`id: autre`, `freeText: true`) quand l'auteur n'en a pas déjà fourni une, et n'en ajoute jamais une seconde. Le contrôle signale `FREE_BRANCH_MISSING` sur un corps externe qui en manque.

## Plan Wayfinder

Un plan ne passe plus par une carte (ADR 0019) : `build` refuse `intent: plan_confirmation`. Le plan s'écrit dans le document `plan` de l'issue (`pc put issues/<id>/documents/plan`) et l'exécution suit sans attente. Une `request_confirmation` ne sert qu'à un effet protégé ou à une action extérieure faite par un tiers ; elle se contrôle en JSON natif par `check` et garde `rejectRequiresReason: true` (ADR 0010).


## Validation d'un texte

`intent: artifact_review`, `prompt` facultatif (sinon titre), `detailsMarkdown`, `recommendation` et `items` :

- `id`, `label` : identifiants et libellés stables, fournis par l'auteur ;
- `excerpt` : passage exact qui sera affiché ;
- `changes` : changements proposés, sans les présenter comme déjà acceptés ;
- `href` : valeur exacte lue sur l'attachement/work product réel, jamais reconstruite ;
- `attachmentId` : seulement l'ID réellement lu, si pertinent ;
- `description` : contexte bref natif, facultatif.

Le générateur produit dans `previewMarkdown` le passage, les changements et le lien complet. Pour une image ou un autre aperçu, utiliser directement `previewMarkdown` au lieu de `excerpt` ; ne pas fournir simultanément les deux car `excerpt` prend priorité. Le générateur n'invente ni attachement, ni lien, ni extrait. S'il manque des éléments, il produit un avertissement, pas une fausse preuve.

Le résultat contient explicitement `approve`, `reject`, `defer`, une raison obligatoire pour `reject` **et** pour `defer` (`requireReasonOn: ["reject","defer"]`) et `allowBulkApprove: false`. Une réponse `defer` ne vaut ni acceptation ni autorisation d'action extérieure.

## Contrôle sans génération

`check` accepte un corps natif et charge `createIssueThreadInteractionSchema` depuis l'installation locale. Cela couvre aussi confirmations et propositions de tâches ; l'analyse qualitative détaillée reste limitée aux questionnaires et verdicts. Les champs inconnus que Zod ignorerait produisent `UNKNOWN_FIELD`. Les valeurs fournies que le schéma transformerait (par exemple un ID avec des espaces autour) produisent `NATIVE_TRANSFORM` : le JSON original reste inchangé, sans correction silencieuse. Le module est local ; `--schema-module` permet de pointer une autre installation explicitement connue, pas un schéma distant.

## Snapshot facultatif

Enregistrer la réponse API de l'issue concernée sous cette enveloppe locale :

```json
{"issueId": "identifiant exact de la task", "attachments": [], "workProducts": []}
```

Les listes ci-dessus sont vides volontairement ; elles doivent être remplies avec des objets API réellement lus. Les liens sont comparés littéralement. Les IDs et URLs de démonstration ne doivent jamais être utilisés pour poster. Un avertissement `REFERENCE_UNVERIFIED` ne disparaît que si un snapshot correspondant est fourni ; même alors, l'accès au document et le passage cité restent à relire avant un envoi distinct.

## Sorties et interprétation

- `card.json` : uniquement le corps natif, jamais le rapport, le snapshot, une commande curl ou des credentials.
- `card.report.json` : état de contrôle natif, empreintes SHA-256, avertissements, limites ; zéro envoi.
- Les sorties existantes ne sont jamais écrasées. Choisir des noms versionnés pour une correction.
- Code 0 : génération/contrôle effectué, avertissements possibles et schéma éventuellement invalide ou non vérifié. Code 2 : entrée JSON ou opération fichier inexploitable, aucune attestation de génération réussie.
- Relire les changements effectués après contrôle ; le hash du rapport doit correspondre au JSON final selon la sérialisation du script. Aucun droit d'exécution ne découle d'un résultat de contrôle.
