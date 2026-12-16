# MON-1845 — Plan d'extraction de `@microvac/plugin-pr-ci-monitor`

Auteur : Takumi — Lead Dev général. Date : 2026-12-16.

## Pourquoi ce document

L'investigation (lecture complète de `server/src/microvac/pr-ci-monitor/*`,
de ses 18 fichiers consommateurs, du mécanisme `BUNDLED_PLUGINS` /
`resolveBundledPlugins`, et du démarrage en production) montre que MON-1845
ne tient pas dans une seule tranche de ~40 min. Ce document fige les faits
trouvés et découpe le travail en 3 sous-issues séquencées, livrées une par
une par des runs séparés du même agent (Takumi), pour rester vérifiable à
chaque étape plutôt que de livrer un déplacement massif et risqué en une fois.

## Faits établis

1. **Les plugins bundlés expédient du JS exécuté tel quel.** Production lance
   `node server/dist-runtime/index.mjs` (`Dockerfile:494`), sans `tsx` ni
   aucun loader TypeScript. `resolveBundledPlugins()`
   (`server/src/microvac/kernel/bundled-plugins.ts`) fait un `require.resolve`
   puis `import()` ordinaire sur le module résolu : Node ne peut pas exécuter
   du `.ts` à cet endroit. Les 15 plugins bundlés existants (task-routing,
   sales, bitwarden, archify, …) ont tous leur hôte serveur (`index.js`) et
   les modules qu'il charge en JS pur, vérifié seulement par
   `tsc --noEmit --allowJs --checkJs` ; seuls les fichiers que le bundler
   client (`esbuild`) ou `vitest` consomment peuvent rester en `.ts`
   (composants React, tests). `decide.ts`, `github.ts`, `policy.ts`,
   `scheduler-hook.ts`, `agent-ci-guard.ts` (~45 Ko) devront donc être
   convertis en JS pour vivre dans le paquet, pas seulement déplacés.

2. **`scheduler-hook.ts` est profondément couplé au cœur serveur.** Il importe
   directement `services/git-credentials.ts`, `services/secrets.ts`,
   `services/issue-comment-writes.ts`, `services/status-card-notifications.ts`,
   `services/delivery-work-notifications.ts`, `services/activity-log.ts`,
   `services/issue-execution-policy.ts`, `services/required-quality-review.ts`,
   `services/issues.ts` (import différé) et la table Drizzle `issues`/
   `issueComments`. Pour vivre dans un paquet npm séparé, ces accès doivent
   passer par un port exposé par le cœur (patron `SalesPort` /
   `attachSalesDatabase`, `server/src/microvac/sales/port.ts`), pas par un
   import relatif qui n'existera plus après le déplacement.

3. **`decide.ts`/`github.ts` sont réutilisés bien au-delà du monitor PR CI** :
   `probe-monitors/scheduler-hook.ts` (crédential + `PrCiFetch`),
   `watch-plan/check-deciders.ts`, `watch-plan/paused-plan-poll.ts`,
   `watch-plan/github-workflow-search.ts`, `watch-plan/npm-registry.ts`,
   `home-dashboard/github-delivery.ts` importent tous
   `../pr-ci-monitor/github.js` ou `decide.js` directement (18 fichiers au
   total référencent `pr-ci-monitor/*`). Ce sont des fonctions pures
   (fetch GitHub, classification CI) : elles restent statiquement
   importables depuis le paquet npm publié, que le plugin soit activé ou
   non — seul `registerMonitorKind(github_pr_checks)` doit dépendre de
   l'activation. Les critères de fin de MON-1845 (grep sans import direct
   dans `heartbeat`/`routes`) sont compatibles avec cette lecture : ces
   fichiers resteront en dépendance npm ordinaire du paquet, pas des
   imports relatifs vers `server/src/microvac/pr-ci-monitor/*` qui n'existera
   plus.

4. **Patron d'activation/désactivation à suivre** : `microvacPorts`
   (`server/src/microvac/kernel/ports.ts`) déclare un port par nom ; un
   plugin l'ouvre dans son propre contexte Cordis
   (`ctx.microvacPorts.open("prCiMonitorPort")`), ce qui démarre et arrête le
   port avec le plugin (mécanisme déjà utilisé par `taskRoutingPort` et
   `salesPort`, câblés dans `server/src/microvac/kernel/start.ts:134`). Le
   port, ouvert dans le contexte du plugin, appelle
   `registerMonitorKind(prCiDefinition)` et retourne un effet Cordis qui
   désenregistre au `ctx.effect` cleanup — c'est le mécanisme réel
   d'armement/désarmement demandé par le ticket (aujourd'hui
   `registerBuiltinMonitorKinds` enregistre `github_pr_checks`
   inconditionnellement dans `heartbeat/scheduling.ts:188`).

## Découpage séquencé

- **MON-1845-A** (ce paquet-ci, fait en premier) : invertir les dépendances de
  `scheduler-hook.ts` vers un port serveur (`server/src/microvac/pr-ci-monitor/port.ts`,
  patron `SalesPort`) sans déplacer les fichiers hors de `server/src` ni
  changer le comportement (toujours enregistré inconditionnellement). Preuve :
  suite de tests pr-ci-monitor verte, CI verte, aucun changement de
  comportement observable.
- **MON-1845-B** : convertir `decide.ts`, `github.ts`, `policy.ts`,
  `scheduler-hook.ts`, `agent-ci-guard.ts` en JS pur, les déplacer dans
  `packages/microvac-pr-ci-monitor` (`@microvac/plugin-pr-ci-monitor`),
  répercuter l'import dans les 18 fichiers consommateurs, ajouter le paquet aux
  dépendances de `server/package.json`. Le kind reste enregistré
  inconditionnellement (pas encore d'interrupteur réel) : c'est l'extraction
  mécanique pure, vérifiable indépendamment de l'activation/désactivation.
  Preuve : `grep` sans import direct de `server/src/microvac/pr-ci-monitor/*`
  dans `heartbeat`/`routes`, suite de tests déplacée et verte, CI verte.
- **MON-1845-C** : interrupteur réel. Ajouter `@microvac/plugin-pr-ci-monitor`
  à `BUNDLED_PLUGINS`, câbler `ctx.microvacPorts.open("prCiMonitorPort")`
  dans l'`apply()` du plugin (enregistrement) avec désenregistrement au
  `ctx.effect` cleanup, activer par défaut dans `microvac.yml` (instance
  d'Antoine), 422 lisible à l'armement d'un monitor `github_pr_checks` quand
  le plugin est éteint, message lisible dans `microvac issue monitor-pr` au
  lieu d'un plantage, rétention des données d'un monitor déjà armé puis
  éteint, reprise fonctionnelle au rallumage. Tests enable/disable dédiés.
  Mise à jour de `docs/microvac/pr-ci-monitor.md`, de l'ADR 0017, et
  commentaire sur MON-1834 documentant le nouveau chemin d'import des
  fonctions de crédential partagées.

Chaque sous-issue est assignée à Takumi (moi), séquencée par
`blockedByIssueIds`, et livrée par un run séparé pour rester dans la taille de
run documentée (MON-1558). MON-1845 reste `in_progress`, propriétaire du
critère de fin global, et applique les trois verdicts.
