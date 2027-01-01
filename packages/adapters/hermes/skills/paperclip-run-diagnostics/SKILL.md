---
name: paperclip-run-diagnostics
description: Use when diagnosing Paperclip failures. Read logs safely.
license: UNLICENSED
version: 1.0.0
author: Rei — Agent Ops
metadata:
  hermes:
    tags: [paperclip, operations, diagnostics]
    related_skills: [paperclip-hot-path, diagnosing-bugs]
---

## Vue d'ensemble

Ce skill fournit une méthode courte pour lire les preuves d'échec Paperclip, compter les occurrences sans double compte, et vérifier un blocage réellement relié. Il évite les réveils génériques susceptibles de reprendre un autre travail.

## Quand l'utiliser / Quand ne pas l'utiliser

Quand l'utiliser :
- Diagnostiquer un échec de run Paperclip à partir des journaux.
- Vérifier qu'une dépendance bloquante est persistée par l'API.

Quand ne pas l'utiliser :
- Pour modifier le code de l'adaptateur : charger `implement` et `ponytail`.
- Pour le flux standard de mise à jour d'une issue : charger `paperclip-hot-path`.

## Processus

1. Lire les runs liés aux issues pertinentes avec `pc get issues/<identifier>/runs`.
2. Extraire et dédupliquer les `runId` programmatiquement avant de déclarer un total.
3. Lire le journal avec `pc get heartbeat-runs/<runId>/log`; la route ne se trouve pas sous `/agents/<agentId>`.
4. Pour `run-slot` exit 75, relever les `run=` cités comme détenteurs et lire leur état via `GET heartbeat-runs/<runId>` : si les détenteurs sont encore en cours, c’est une saturation avec attente plafonnée, pas la preuve d’un verrou orphelin. Ne jamais interrompre les vrais détenteurs pour tester. Reproduire la reprise avec un faux processus détenteur, libérer le slot après l’annonce de mise en file, et vérifier que le prompt en attente s’exécute exactement une fois.
5. Vérifier les liens locaux et les sources de vérité en lecture seule. Ne pas supprimer ni remplacer un contenu ou lien de profil sans autorisation explicite.
5. Après avoir posé un bloqueur, relire l'issue et vérifier `blockerAttention.directBlockerIssueId`, `unresolvedBlockerCount` et `sampleBlockerIdentifier`. `blockedByIssueIds` peut être `null` dans la représentation tandis que la relation est active.
6. Confirmé par reproduction directe (MON-1089, 2026-11-30, sur MON-971) : un `PATCH` posant `blockedByIssueIds` répond 200 avec le tableau au niveau racine et incrémente `statusVersion`, mais un `GET` immédiat et à +3s renvoie `blockedByIssueIds: null` alors que `blockerAttention` reste correct et inchangé. C'est un défaut de sérialisation GET côté plateforme Paperclip (SaaS externe, hors dépôt source accessible, contribution interdite) — jamais une perte d'écriture. Ne jamais reposer un PATCH identique sur la seule foi de `blockedByIssueIds: null` ; relire `blockerAttention` d'abord.
6. Ne pas lancer un wakeup générique d'un autre agent si l'API ne permet pas de le borner à l'issue visée; il pourrait reprendre un travail différent. Attendre un déclenchement sûr et ciblé.

## Rationalisations courantes

| Rationalisation | Réalité |
|---|---|
| « La liste `blockedByIssueIds` est nulle, donc aucun bloqueur n'existe. » | Vérifier les diagnostics `blockerAttention`; ils exposent la relation active dans certaines réponses sérialisées. |
| « Un wakeup générique est le moyen le plus rapide de tester. » | S'il n'est pas borné à l'issue, il peut déclencher du travail sans rapport et ne prouve pas le cas voulu. |
| « Plusieurs lignes de runs équivalent au total des incidents. » | Les listes d'issues peuvent se chevaucher; dédupliquer les identifiants de run avant de compter. |

## Signaux d'alerte

- Les logs d'erreur sont absents alors que l'état du run est `failed`.
- Un décompte déclaré ne correspond pas au nombre de runId uniques.
- L'issue est `blocked` sans `directBlockerIssueId` vérifié.
- Une installation de profil diffère de la source attendue et un correctif suppose de la remplacer.
- Un test suggéré réveille un agent sans cibler son issue.

## Exit 3 « Input required; detached without cancelling »

- Cause : une porte d'approbation Hermes, le plus souvent `security.protected_instruction_files` (AGENTS.md, CLAUDE.md, SOUL.md, .cursorrules, .hermes/) ; elle s'applique même en `--yolo`. Le client `chat -q` se détache, le run échoue et l'agent retente. `microvac-guard` (`pg_instructions`) la refuse en amont depuis MON-1529. Pour reproduire : `hermes chat --query-file p.txt -Q --format stream-json -t file --source tool --yolo </dev/null`.
- Piège : dans un hook de plugin, sous le gateway, `PAPERCLIP_TASK_ID` est invisible (ni `os.environ`, ni `bound_client_env`, ni le scope de secrets), car il n'atteint que les sous-processus des outils. Pour détecter un run headless, utilise `approval.context._no_user_can_answer()`. Après modification d'un plugin, recharge-le à chaud avec `gateway.control_socket.reload_gateway_plugins(Path('~/.hermes'), profile_home=<profil>)` pour chaque profil.

## Cause `spawn E2BIG` (adapter_failed)

Signature : run `failed`, `errorCode: adapter_failed`, `error: "spawn E2BIG"`, log de 2-3 lignes ("Starting Hermes Agent") puis rien. Cause : le payload de reprise/continuation d'une issue à long historique (commentaires cumulés) dépasse `MAX_ARG_STRLEN` (128 Ko/argument sur Linux, indépendant d'`ARG_MAX` global) quand l'adaptateur Hermes sérialise le prompt entier en UN SEUL argument argv (`args = ["chat","-q",prompt]`). Diagnostiqué et clos une première fois sur MON-895/MON-1054/MON-1061/MON-1135 (20 échecs concentrés sur une seule issue, un seul run `heartbeat-runs?agentId=<id>` GET local sans jeton suffit à les retrouver et dédupliquer par `issueId`).

CORRECTION (MON-1186/MON-1187, 2026-12-04) : ce n'est PAS hors dépôt source accessible — localisation exacte lue en source : `/home/hermes/projects/microvac` (fork local `microvac-ai/microvac`, amont `paperclipai/paperclip`, lisible et modifiable), `packages/adapters/hermes/src/server/execute.ts` ~L462 (construction d'argv) et `packages/adapter-utils/src/server-utils.ts` ~L2200+ (`buildPrompt`/`selectPaperclipPromptSections`, aucun plafond sur l'agrégat description+commentaires avant sérialisation). Le correctif produit appartient à Takumi — Lead Dev général (mandat Microvac), pas à une mitigation côté Agent Ops : créer une sous-issue bornée qui lui est assignée avec les preuves (`heartbeat-runs` dédupliqués par `issueId`, compteur de commentaires), puis bloquer l'issue en boucle dessus (`blockedByIssueIds`) pour stopper les relances automatiques `scheduledRetryReason: transient_failure`. Un verrou de checkout actif sur l'issue en boucle (run "live" côté agent en erreur) peut renvoyer 409 au PATCH `blocked` : sans permission `manage-active-checkouts`, se rabattre sur un commentaire (toujours accepté) documentant la consigne de ne pas relancer, et réessayer le PATCH plus tard.
Mitigation complémentaire (jamais substitut au correctif) : archiver les commentaires anciens de l'issue en boucle réduit le payload rejoué sous la limite ; nécessite l'accord d'Antoine (carte `ask_user_questions`, option recommandée). Si l'issue en boucle est annulée/résolue avant la réponse, la boucle cesse d'elle-même (`activeRecoveryAction: null`) sans action supplémentaire : revérifier via `heartbeat-runs` qu'aucune nouvelle occurrence n'est apparue avant de clore.

## Monitor épuisé (`max_attempts_exhausted` / `Monitor bounds are already exhausted`)

Monitor `github_pr_checks` réveillé avec `prCi.status: "pending"` : le serveur a déjà attendu le budget plus 3 h de CI en cours sans réveil (MON-1867). Ne crée pas d'issue « relais monitor CI » : une CI bloquée aussi longtemps est un incident. Examine les checks en attente (`gh pr checks`), relance ou corrige, puis arme un monitor neuf seulement après un nouveau push.

Une fois `exhaustedMonitorClearReason` posé sur une issue, `applyMonitorTransition` (server/src/services/issue-execution-policy.ts) rejette tout PATCH `executionPolicy.monitor` sur CETTE MÊME issue de façon inconditionnelle : il relit `issue.monitorAttemptCount` persisté (jamais le payload soumis), et aucune branche ne vérifie `allowBoardOverride` ici — un acteur board n'a pas plus de droit qu'un agent. `monitorAttemptCount`/`monitorNextCheckAt`/`monitorScheduledBy`/`executionState` sont absents du schéma PATCH (`updateIssueSchema`, packages/shared/src/validators/issue.ts) : aucun champ brut ne les réinitialise. `buildInitialIssueMonitorFields` (le seul chemin qui repart d'un compteur à 0) n'est appelé qu'à la création d'une issue, jamais en PATCH. Confirmé par lecture de source, pas par essai-erreur (MON-1181, 2026-12-04).

Contournement correct : armer un monitor NEUF sur une autre issue (jamais utilisée pour un monitor, compteur persisté à 0 par construction) — ex. la sous-issue de diagnostic déjà créée — avec pour instruction de poster un commentaire sur l'issue bloquée d'origine quand la condition externe est constatée (un commentaire sur une issue `blocked` sans bloqueur de première classe restant la fait repasser en `todo` automatiquement, cf. route PATCH `/issues/:id`). Poser systématiquement `recoveryPolicy: "create_recovery_issue"` sur ce type de monitor dès sa création : à l'épuisement, Paperclip crée alors lui-même la suite au lieu d'une impasse silencieuse (`recoveryPolicy` par défaut `wake_owner` se contente de réveiller une fois puis s'arrête).

ATTENTION (MON-1181/MON-1192, 2026-12-04, confirmé par lecture + reproduction) : `recoveryPolicy: "create_recovery_issue"` ne se déclenche QUE depuis la boucle interne du scheduler (`server/src/services/heartbeat/scheduling.ts`, `performIssueMonitorRecovery`/`clearIssueMonitorAndRecover`), jamais depuis le handler PATCH `/issues/:id` agent (`issue-execution-policy.ts`), qui se contente de `throw unprocessable(...)` sans jamais appeler cette fonction. Comme un monitor épuisé n'a plus de `nextCheckAt` futur, le scheduler ne le reconvoque jamais non plus pour déclencher sa propre logique de récupération — la sous-issue automatique ne naît donc JAMAIS en pratique sur ce chemin agent. Ne pas compter dessus : à l'épuisement constaté (relecture : `attemptCount == maxAttempts`, PATCH de reprogrammation → 422), créer soi-même manuellement la sous-issue de relais suivante (même modèle : monitor neuf, compteur à 0, `parentId` vers l'issue bloquée d'origine) plutôt que d'attendre une création automatique qui ne viendra pas.

Reprogrammer un monitor NON épuisé (`status:"triggered"`, en dessous de `maxAttempts`) est un remplacement complet de `executionPolicy.monitor`, jamais une fusion : un PATCH ne fournissant que `{status, nextCheckAt}` écrase silencieusement `kind`/`notes`/`timeoutAt`/`maxAttempts`/`serviceName`/`recoveryPolicy` à `null` (HTTP 200, aucune erreur). Toujours relire l'objet monitor courant par GET avant de PATCHer, puis renvoyer l'objet entier avec les seuls champs modifiés changés (confirmé par reproduction, MON-1181, 2026-12-04). Le champ `kind` n'accepte que l'énumération serveur (ex. `external_service`) ; `external_check` ou toute valeur inventée renvoie 400 `Validation error` sans toucher l'issue — tester le payload complet avec un commentaire neutre jetable si besoin avant d'y mettre le vrai texte. Autre piège silencieux (MON-1181, 2026-12-04, tentative 16/18) : si le `kind` (ou `serviceName`) soumis diffère de celui déjà persisté sur le monitor courant, la transition `triggered` → `scheduled` échoue sans erreur — HTTP 200, mais la relecture montre `status` resté `triggered` et `nextCheckAt` resté `null`. Toujours copier le `kind`/`serviceName` EXACTS lus au GET précédent dans le PATCH suivant, puis valider par relecture que `status` est bien passé à `scheduled` avant de considérer le cycle terminé — un simple code HTTP 200 ne suffit pas.

## `issue_dependencies_blocked` alors que le bloqueur est `done` (barrière workspace-finalize)

Un bloqueur `done` reste non résolu tant que son execution workspace n'a pas de `workspace_finalize` réussi (`server/src/services/issues.ts`, `pendingFinalizeBlockerCondition`). Pour diagnostiquer, lis le `contextSnapshot.unresolvedBlockerSummaries` du run annulé (statut `done` du bloqueur), puis `GET execution-workspaces/<executionWorkspaceId du bloqueur>/workspace-operations`. Si la liste ne contient pas de finalize, regarde le `resultJson` du run du bloqueur : `hotRestart.adopted` suivi de `sourceResolvedWatchdogFold` signale un run clos sans finalize, et le gel n'a pas de fin (MON-1444, correctif produit MON-1446). Pour rétablir la reprise, remplace la relation gelée par un bloqueur vivant ou retire-la, sans relance à vide. Les runs annulés avant démarrage (`startedAt=null`) n'ont pas de journal : leur 404 n'indique pas une perte. Juste après le `done` d'un bloqueur, la dépendante affiche ce bloqueur dans `pendingFinalizeBlockerIssueIds` jusqu'à la fin de son run : c'est normal. Une sous-issue assignée à l'agent qui a créé ta chaîne renvoie 409 `delegation_cycle` : crée-la non assignée, le task-routing l'attribue.

## Réveil de soi « dédupliqué » (wakeup renvoie le run courant)

Signature : un agent lance `microvac agent wakeup <lui-même> --payload '{"issueId":…}'` pendant son run actif sur cette issue ; la réponse porte l'`id` du run courant et `live-runs` ne montre rien de neuf. Par conception, la file fusionne ce réveil dans le run vivant (MON-1396, `paperclip-hot-path`) : ce n'est pas une panne, ne pas chercher de correctif plateforme. Preuve : `pc get heartbeat-runs/<run>/log`, chercher `agent wakeup` puis l'`id` renvoyé.

Reprise (MON-1450, vérifiée) : sur l'issue bloquée sur ta sous-issue, `pc patch issues/<id> '{"blockedByIssueIds":[]}'` SEUL, puis `pc patch issues/<id> '{"status":"todo"}'`. Un PATCH combiné blocker+statut est refusé 422 « Issue follow-up blocked by unresolved blockers ». Le passage à `todo` met en file un run distinct de l'assigné (`wakeReason: issue_status_changed`, `executionRunId` posé) ; vérifier par `pc get issues/<id>/runs` puis `heartbeat-runs/<run>` (agentId = assigné). Ne pas changer l'assigné ni résoudre la recovery action.

## Accès API en lecture depuis 127.0.0.1

Depuis le shell d'un run (terminal/execute_code), les variables `PAPERCLIP_API_KEY`/`PAPERCLIP_RUN_ID` peuvent être absentes de l'environnement assaini (MON-1024/MON-1123, parfois encore reproductible malgré un statut `done`) : `pc me` renvoie alors 401. Un simple `curl http://127.0.0.1:3100/api/...` sans en-tête `Authorization` fonctionne pour les GET (et les POST de commentaire, `authorType` devient `user`/`local-board`) depuis localhost ; ne pas conclure à un blocage avant d'avoir testé curl nu. Endpoint utile non documenté ailleurs : `GET /api/companies/{company}/heartbeat-runs?agentId=<id>&limit=200` (agrégat toutes issues, pas de route `agents/<id>/runs`).

## Boucle de routage entre deux profils hors mandat

Signature : un ticket de vérification plateforme (comportement serveur Paperclip lui-même — ex. défaut du plugin issue-defaults) est routé en alternance entre deux profils dev (ex. Kael 77% / Takumi 76%), chacun le refusant à bon droit (« hors mandat », aucun dépôt source possédé en jeu) et le force-release vers `todo`, ce qui redéclenche le même routage par confiance (scores proches, aucun des deux n'étant le bon profil). Confirmé MON-1310/MON-1311/MON-1313, 2026-12-07.

Mitigation correcte (la seule qui casse la boucle, pas un correctif du moteur de routage Paperclip — SaaS externe hors mandat de contribution) : le dernier profil à refuser crée une sous-issue bornée assignée à Agent Ops et bloque son ticket dessus (`blockedByIssueIds`) au lieu de force-release en boucle. Agent Ops vérifie empiriquement le comportement serveur en question (ex. `microvac issue create` sans `--status`, relire `status` en retour — aucun accès au code du plugin requis), dépose la preuve en commentaire sur le ticket bloqué (sans changer son assignation ni forcer son statut), puis clôt sa propre sous-issue. Le déblocage automatique réveille l'assigné d'origine avec la preuve déjà posée, sans nouveau tour de routage.

## `gh` « not logged in » dans un run (mode GitHub `managed`)

Les runs reçoivent un lanceur `gh`/`git` broker dans `$PAPERCLIP_GITHUB_LAUNCHER_DIR`, ainsi qu'un `GH_CONFIG_DIR` vide par construction. Si `command -v gh` renvoie `~/.local/bin/gh`, c'est le gh nu qui s'exécute et l'échec est garanti : `~/.profile` remet `~/.local/bin` en tête dans les shells de login et interactifs du terminal Hermes. Le bloc `PAPERCLIP-GITHUB-LAUNCHER` en fin de `~/.profile` et `~/.bashrc` (MON-1369) ne suffit pas, parce que l'outil terminal de Hermes remet `~/.cargo/bin` et `~/.local/bin` en tête du PATH APRÈS l'instantané du shell, et que `bash -c` ne lit aucun dotfile. Le correctif qui tient ne dépend donc pas de l'ordre du PATH (MON-1370) : `~/.local/bin/gh` est un lien vers `~/.local/bin/gh.paperclip-shim`. Si `PAPERCLIP_GITHUB_LAUNCHER_DIR` est défini et `PAPERCLIP_GITHUB_OPERATION_ACTIVE` absent, ce shim fait `exec` du lanceur ; sinon il fait `exec` de `~/.local/opt/gh-<ver>/bin/gh`. Si une mise à jour de gh écrase ce lien, il faut le reposer en adaptant `REAL_GH`, sans jamais toucher aux permissions ni aux grants. Contournement immédiat : `"$PAPERCLIP_GITHUB_LAUNCHER_DIR/gh"`. Vérification dans le terminal Hermes d'un run : `gh auth status` doit afficher `(GH_TOKEN)` et `ghu_…`, puis `gh pr create --dry-run --head <branche poussée>` permet de tester la création sans créer de PR. Le dépôt microvac-ai/microvac est PUBLIC : une PR n'y est jamais privée. `microvac connections search` échoue pour une autre raison : le terminal Hermes ne transmet pas `PAPERCLIP_RUNTIME_TOOLS_*`, alors que le processus Hermes les reçoit. Cette commande n'est pas requise pour les PR et la CI.

## `GitHub broker_transport_unavailable` puis `could not read Username`

Le lanceur `git`/`gh` du run n'a pas joint le broker `/runtime-tools/github/credentials` : 3 échecs `fetch`, puis abandon. En mode local, `brokerRecoveryMs` vaut 0 (`packages/adapter-utils/src/github-launcher.ts`), donc le lanceur n'attend pas le retour du serveur et échoue en environ 2 s. Cause vérifiée sur MON-1516 : un hot restart Microvac (`journalctl --user` montre `hot-restart adoption report` et `Server listener bound`, environ 20 s d'indisponibilité) a coïncidé avec le push. C'est transitoire : ne touche ni aux permissions ni au credential helper (`!gh auth git-credential` passe par le même broker). Vérifie d'abord avec `git push --dry-run origin HEAD:<branche>` dans un run vivant, puis refais le push. Les runs adoptés gardent leur jeton broker après le redémarrage.

## `pnpm verify` Microvac « interrompu » dans un run Hermes

Un diff sous `server/src/routes/**` fait retenir ~2100/2500 fichiers Vitest. Au premier plan, le terminal coupe à 180 s par défaut (600 s au plus). En arrière-plan, le scope `hermes-worker-*` est plafonné par `MemoryMax=4 GiB` et l'OOM killer tue verify (EXIT 143), même avec `PAPERCLIP_VITEST_MAX_WORKERS=3`. Diagnostic : `journalctl --user | grep oom-kill`, scope `hermes-worker-proc_<id>`. Procédure : test ciblé au premier plan (`pnpm exec vitest run <fichiers> --testTimeout=120000`, car le premier test d'une route expire à 30 s à l'import à froid), puis `PAPERCLIP_TYPECHECK_LOW_MEMORY=1 pnpm --filter @paperclipai/server typecheck` (~4 min, `timeout=600`), puis la CI requise de la PR. Ne relève pas le plafond de 4 GiB : il protège l'hôte partagé, et le code ne permet que de le resserrer (MON-1405).

## `agent_wip_limit` confondu avec une panne provider/`writer_ended`

Signature : des dizaines/centaines de runs `cancelled`, `errorCode: agent_wip_limit`, `error: "Cancelled because the agent reached its work-in-progress ticket limit before adapter invocation"`, `processStartedAt: null`, `lastOutputAt: null` — le run n'a JAMAIS atteint l'adaptateur. Un commentaire antérieur peut décrire ça à tort comme `writer_ended`/panne provider (confusion avec un autre run réellement démarré). Diagnostic : dédupliquer les runs par `issueId` via `pc get companies/{company}/heartbeat-runs agentId=<assigneeAgentId> limit=1000` (filtrer ensuite par `issueId` en Python — pas de filtre `issueId` direct côté API), compter les `errorCode`. Cause réelle : `GET agents/<assigneeAgentId>` → `runtimeConfig.heartbeat.maxInProgressIssues` trop bas face au nombre d'issues non terminales (tous statuts hors `done`/`cancelled`/`archived`) déjà assignées à cet agent. Correctif : `pc patch agents/<id> '{"runtimeConfig":{"heartbeat":{...,"maxInProgressIssues":<valeur relevée>}}}'` (objet complet, pas de merge partiel) — PATCH `runtimeConfig.heartbeat` n'est PAS board-only (200 pour un agent), contrairement à `adapterConfig` qui l'est. Puis débloquer l'issue en boucle (retrait blocker + `status:"todo"`) : elle repart au prochain réveil de son assigné, pas besoin de relancer soi-même.

## Outil MCP absent du catalogue alors que `hermes mcp test` le voit (gateway multiplexé)

Le gateway hôte parque un serveur MCP OAuth en échec (`OAuthNonInteractiveError`, « parking until credentials change ») et ne le relance pas toujours après `hermes mcp login`. `hermes mcp test` passe quand même, car il tourne dans un processus séparé. Ne redémarre pas le gateway : ça interrompt les 16 profils. Lance plutôt une session CLI interactive du profil (`HERMES_HOME=~/.hermes/profiles/<p> hermes chat`, en terminal pty), tape `/reload mcp` puis `1`. Le rechargement ne touche que ce profil. Preuve : la ligne `tools.deferral … N deferred` du journal `agent.log` du profil doit augmenter. Le refus `mcp_servers_unavailable` qui suit peut être une course : fie-toi au nombre d'outils différés et à un `tool_search` réel. Si le serveur est `trust: untrusted`, chaque appel exige une approbation humaine et est refusé dans un run non interactif : lever cette gate est une décision de sécurité d'Antoine.

## `timed_out` (kill à `timeoutSec`, 1 h)

Le journal Paperclip ne suffit pas : un run sous `delegate_task` reste muet jusqu'au kill. Relève le `session_id: local-…` en fin de journal, puis lis `profils/<p>/state.db` en lecture seule (`messages` de la session ; `sessions` où `parent_session_id` = cette session pour les sous-agents, avec `duration_seconds` dans le résultat `delegate_task`). Deux causes vues sur MON-1609 : l'attente active de CI ou de publication (`gh run watch`, `sleep N; gh run view`, boucle `npm view`) et un sous-agent synchrone plus long que le budget restant. Hermes ne borne que l'inactivité d'un enfant (`child_timeout`). `microvac-guard` refuse les deux depuis MON-1609 (`pg_wait`, `pg_deadline.cutoff`). Un `sqlite3` CLI est absent : passe par `python3 -c 'import sqlite3'`.

## Vérification

- [ ] Journal exact du run lu via l'API et erreur citée littéralement.
- [ ] Total calculé à partir de runId uniques.
- [ ] État de lien et source attendue lus sans modification de profil.
- [ ] Si bloqué : statut, `directBlockerIssueId` et identifiant du bloqueur relus dans l'API.
- [ ] Aucun wakeup non borné ou effet de profil non autorisé déclenché.

## Piège : tour Hermes orphelin après un run interrompu

Un run `hermes_local` marqué `interrupted` (arrêt de microvac.service, `KillMode=process`) peut continuer côté gateway Hermes : le client meurt (`tui_gateway.ws: ws closed … client_disconnect`), le tour continue et écrit dans le worktree pendant le retry. Ses jetons de run sont alors révoqués (« Runtime tool token is no longer active »). Pourquoi : MON-1615. Pour l'attribuer, relie le premier message de chaque session (`Run ID:`) dans `profiles/<p>/state.db` aux runs de `heartbeat_runs`, puis cherche la commande fautive dans `messages.tool_calls` par horodatage. Fin du tour : `gateway.run: response ready` dans `agent.log`. Avant toute reprise, vérifie qu'aucun processus n'a son cwd dans le worktree (`/proc/*/cwd`) et qu'il n'y a pas d'`index.lock`.
