# ADR 0038 — Skills de flotte et garde livrés par l'adaptateur Hermes

- Statut : accepté (2026-12-14)
- Contexte amont : company-os ADR 0029 §2 (« Recentrer company-os sur le socle de flotte »), lot 3c

## Contexte

Les agents `hermes_local` recevaient depuis le dépôt company-os, par liens posés
à la main ou par des scripts d'installation :

- cinq skills d'exploitation : `paperclip-hot-path`, `paperclip-question-cards`,
  `paperclip-deliverables`, `paperclip-run-diagnostics`, `wayfinder-paperclip` ;
- le plugin Hermes `paperclip-guard` (garde des skills partagés, échéance douce
  du run, refus des vidages de fichier par le terminal).

De plus, `microvac.service` lançait en `ExecStartPre` le script company-os
`paperclip-refresh-skill-links.py`. La réconciliation des skills compare la
cible d'un lien à la source **lexicalement** : un lien laissé par une version
précédente de l'installation (`cli/installs/npm/<ancienne>/…`, toujours présente
pour le retour arrière) ou passant par `cli/current/…` est « occupé par une autre
installation » et le run échoue. Le script retirait ces liens à chaque démarrage.

## Décision

1. Les cinq skills sont livrées dans `packages/adapters/hermes/skills/`, le
   plugin dans `packages/adapters/hermes/plugins/paperclip-guard/` (publié :
   `files` du paquet). Leurs tests Python vivent dans `runtime/tests/`.
2. À chaque réconciliation de skills d'un run, l'adaptateur lie ces skills dans
   `$HERMES_HOME/skills/<nom>` et le plugin dans `$HERMES_HOME/plugins/<nom>`.
   L'adaptateur possède ces noms : tout autre lien symbolique (copie company-os,
   version précédente, lien cassé) est remplacé de façon atomique ; un vrai
   dossier n'est jamais touché. `fleetSkills: false` dans la configuration de
   l'agent désactive la distribution. L'activation du plugin reste dans le
   `config.yaml` du profil (`plugins.enabled`), que l'adaptateur n'écrit pas.
3. Correction de la comparaison : avant de lier une skill gérée, l'adaptateur
   retire un lien qui vise une autre installation de la **même** skill
   empaquetée (même chemin après le dernier `node_modules/`) ou qui se résout
   vers le même dossier réel. Un lien vers autre chose reste une erreur
   « occupied by another installation ».
4. Le drop-in `skill-links.conf` et `paperclip-refresh-skill-links.py` sont
   retirés de la production et de company-os une fois cette version déployée.
   La copie company-os de `paperclip-converting-plans-to-tasks` disparaît : la
   skill livrée par Microvac fait foi.

## Conséquences

- Plus de couplage `microvac.service` → company-os au démarrage.
- Une mise à jour ou un retour arrière de Microvac ne casse plus les liens de
  skills : le run suivant les refait vers l'installation courante.
- Toute modification de ces skills ou du plugin passe par une PR Microvac et
  une release.
- Tous les profils `hermes_local` reçoivent les cinq skills (une ligne chacune
  dans l'index des skills).
