# Publications : tranche transactionnelle du desk

Statut : partiel (MON-1944). Le modèle « desk du plugin » ci-dessous est rejeté ; le correctif post-commit et la décision technique sont décrits en fin de document. L'exécution métier de start-validation depuis le plugin, exigée par MON-1944, reste à réaliser : le port serveur exécute actuellement la transition.

## Contrat candidat

La route conserve l'authentification, les contrôles d'accès company et la validation de ses entrées. Elle obtient le desk actif à chaque requête ; un même jeton de cycle de vie associe activation et desk, et une ancienne désactivation ne retire pas le desk courant. Un desk absent conduit à 404. La sémantique des requêtes déjà entrées lors d'une désactivation doit être explicitée et testée.

Pour `start-validation`, le desk du plugin orchestre une capacité transactionnelle fournie par le serveur pour la seule requête autorisée : elle lie company, identifiant, version attendue et acteur aux valeurs contrôlées par la route. La capacité n'est pas enregistrée globalement ni ouverte directement par un plugin. L'hôte verrouille la ligne de cette company, vérifie la version, appelle de façon synchrone le calcul métier du desk, valide l'état renvoyé et n'écrit que les champs autorisés. L'action d'audit est fixée par l'hôte pour cette opération ; la mise à jour et l'audit sont dans une transaction. Une erreur annule les deux. Les notifications ne doivent partir qu'après commit.

Le calcul métier doit vraiment appartenir au plugin, sans donner à celui-ci une capacité de transition arbitraire susceptible de contourner l'autorisation humaine d'envoi. Avant implémentation, définir une validation hôte indépendante de l'état admissible sans reproduire durablement une seconde machine à états ; identifier l'unique propriétaire du garde et préserver l'API partagée existante.

## Risques à résoudre avant le code

- `microvacPorts.open` ne distingue pas les plugins : ne pas y exposer une capacité de mutation prenant un acteur ou une company choisis par l'appelant.
- Un callback qui renvoie un état arbitraire ou une Promise peut contourner le garde, produire un incrément partiel ou bloquer la transaction. Rejeter les résultats non synchrones et non conformes ; borner les champs.
- Le registre du desk et l'activation ne doivent pas diverger lors des rechargements ; une requête doit effectivement appeler le desk enregistré.
- La base n'est pas disponible à l'initialisation du kernel : ne pas présumer qu'elle est accessible depuis le port ouvert au démarrage.
- Préserver les erreurs HTTP et le contrat de `InvalidPublicationTransitionError` même si plusieurs copies du module sont chargées.
- L'audit en base est transactionnel, mais `logActivity` émet actuellement des événements avant commit : vérifier et couvrir explicitement la publication post-commit.
- Tester concurrence, version obsolète, rollback de l'audit, accès inter-company et acteur non autorisé, activation/désactivation et désactivation périmée ; prouver red-green sur l'interface HTTP et l'exécution effective du desk.

## Revue adversariale, cycle 1

Route croisée vérifiée : Anthropic Claude Opus 5.5, contexte vierge, le 17 décembre 2026 ; auteur OpenAI Codex. L'artefact initial proposait une capacité générique `transition(companyId,id,expectedVersion,actor,callback)` exposée au plugin. Verdict : à ne pas implémenter sous cette forme.

Constats valides et actionnables : absence de chemin HTTP vers le desk ; risque de divergence d'activation ; DB indisponible au démarrage ; capacité ouvrable par tout plugin avec acteur et company forgés ; état, action d'audit et détails arbitraires ; callback asynchrone ou récursif ; notifications avant commit ; incompatibilité possible d'`instanceof` entre copies ; version invalide masquée en conflit. Le verrou, la version conditionnelle et l'écriture du journal dans la même transaction existaient déjà.

## Revue adversariale, cycle 2

Route croisée vérifiée : Anthropic Claude Opus 5.5, contexte vierge, le 17 décembre 2026. La proposition révisée reste insuffisamment spécifiée ; elle n'est pas validée.

Constats valides et actionnables : validation indépendante non définie sans duplication du garde ; champs modifiables non énumérés (des approbations falsifiées pourraient sauter une phase) ; enregistrement du desk détournable via `microvacPorts.open` ; entrée mutable partageant `phaseApprovals` ; type d'origine à préserver ; sémantique de désactivation en cours de requête et ordre du 404 à fixer ; capacité capturable ou réentrante ; statut d'erreur des résultats invalides non défini ; ancien chemin à retirer ; effet de l'activation sur le scan à préserver. `logActivity` dispose déjà d'un mécanisme post-commit à utiliser : le risque est son absence d'emploi ici, non l'absence de mécanisme. Vérifier les scénarios contre le code avant de trancher.

Arrêt : décomposition. Les problèmes substantiels ne sont pas résolus ; aucun contrat définitif ni code métier ne sont déclarés livrés. La suite doit définir l'autorité exacte du plugin et du garde unique, réconcilier ces constats, puis obtenir une nouvelle revue croisée (cycle 3 au maximum) avant implémentation.

## Candidat de reprise — à soumettre au cycle 3, non validé

Le serveur lie statiquement le desk issu du paquet Publications de confiance ; aucun desk fourni par `microvacPorts.open` ni callback fourni par un plugin n'est enregistré. Le port de cycle de vie ne fournit aucune capacité de mutation. La route vérifie la présence de l'activation en premier, puis la validation et l'accès company existants ; elle capture l'activation et le desk pour la requête. Une requête déjà entrée peut achever sa transaction même après désactivation ; une requête nouvelle reçoit 404. La désactivation d'un ancien contexte ne révoque pas l'activation courante. Le scan conserve la même condition d'activation.

La route crée une opération exclusivement liée à son companyId, son id, sa version et son acteur vérifiés ; aucun de ces paramètres ne peut être choisi par le desk. Dans la transaction, l'hôte verrouille la ligne filtrée par companyId et id, compare la version, puis invoque synchroniquement le desk lié statiquement sur une copie profonde de l'état. Le desk exécute le garde `startValidation` partagé existant, unique source de la règle métier, et renvoie le résultat. Pour limiter l'autorité de la sortie sans réimplémenter le garde, l'hôte ne persiste que le champ status, doit refuser tout résultat asynchrone ou mal formé, et n'accepte qu'une phase de validation connue ; type et phaseApprovals ne sont jamais écrits depuis le résultat. L'hôte fixe l'action d'audit, écrit version et audit dans la même transaction, puis ne diffuse les événements qu'après son commit. Toute erreur annule la transaction. L'erreur publique de transition reste compatible avec l'export partagé. L'ancien chemin `startValidation` sans desk est retiré.

Points à réfuter avant de figer : l'activation actuelle est-elle falsifiable par un autre plugin via `microvacPorts.open` ? Le filtre de sortie « phase connue » suffit-il pour éviter de contourner une phase par un desk défectueux ? Une importation statique est-elle compatible avec le chargement, l'activation et la distribution du paquet ? Les types et erreurs conservent-ils leur identité entre modules ? Aucun de ces points n'est considéré résolu par ce texte.

## Cycle 3/3 — revue croisée et réconciliation

Revue adversariale en contexte vierge : route `deep`, fournisseur Anthropic, Claude Opus 5.5 ; auteur OpenAI Codex. Verdict : candidat insuffisant ; ne pas l'implémenter comme contrat final.

- **Valide — activation falsifiable.** `kernel/ports.ts` ouvre le port sans vérifier l'identité ; `publications/port.ts` remplace le symbole actif au dernier appel. Un autre plugin ayant accès au port peut activer les routes et le scan, ou laisser l'activation en place après l'arrêt de Publications. Il faut une autorité de cycle de vie authentifiée, liée à l'instance effectivement chargée.
- **Valide — garde incohérent.** Une phase connue n'est pas forcément la première du type : pour `linkedin_text_media`, accepter `editorial_review` contourne `media_review`. La copie et le filtrage ne prouvent pas la règle unique ni son respect pour un état non draft. Le modèle de confiance du desk doit être explicite : ni se fier aveuglément à une sortie interchangeable, ni maintenir deux machines incohérentes.
- **Valide — exécution et versions.** L'import statique depuis le serveur n'établit pas que l'instance activée du plugin exécute l'opération : une version différente pourrait être chargée par le loader. Le paquet n'expose actuellement aucun desk et ne dépend pas de shared. Vérifier la distribution et l'identité de version avant de choisir cette voie.
- **Valide — audit et erreurs.** `recordActivity` ne transmet pas le tampon post-commit à `logActivity` : un événement peut précéder un rollback. Définir aussi le comportement en cas d'échec de notification après commit : la transaction déjà validée ne peut être annulée. `instanceof` ne garantit pas la compatibilité des erreurs entre copies de shared ; préciser les codes HTTP et le traitement d'un résultat asynchrone rejeté.
- **À vérifier, sans le présenter comme établi.** La possibilité de versions de plugin différentes entre loader et import statique, ainsi que l'impact effectif d'un défaut de publication après commit, demandent une reproduction. La proposition ne spécifie pas non plus la préservation des détails d'audit `fromStatus`/`toStatus`.

Arrêt à trois cycles : constats substantiels non résolus. Décomposer d'abord l'autorité de cycle de vie en tranche autonome testée ; reprendre ensuite la conception de la transition sur cette base. Aucune opération verticale, revue de sécurité du diff ni validation red-green ne sont déclarées réalisées ici.

## MON-2082 — preuves et limites

| Question | Preuve | Limite |
| --- | --- | --- |
| Identité après échec d'import | `loader-lifecycle.test.ts` : Loader réel, échec d'import injecté après désactivation ; l'Entry conserve le namespace précédent, la fibre précédente est disposée, la reprise réutilise le namespace et crée une nouvelle fibre. | Ne couvre pas un échec d'activation, ni plusieurs copies/versionnements de modules. L'import est délibérément fauté au point d'entrée du Loader. |
| Annulation après écritures | `routes.test.ts` : HTTP réel vers Express et PostgreSQL embarqué, garde partagé réel ; un trigger de contrainte différé constate la ligne `media_review`, version 2 et sa ligne d'audit, puis lève une erreur au commit. HTTP 500, état et audit antérieurs conservés, aucune diffusion post-commit. | Authentification injectée dans le harnais HTTP, pas de serveur installé ni de panne réelle de stockage ; le trigger est une faute de test. |
| Conflit et acteur interdit | `routes.test.ts` couvre version obsolète, concurrence et refus d'autorisation d'envoi par un agent sur PostgreSQL. | Les refus précèdent l'écriture : ils ne démontrent pas le rollback après écriture. |
| Autorité et machine métier | Le résidu MON-2014 pendant import/patch-context est reproduit ; le garde reste dans le serveur. | Aucune validation du candidat desk rejeté, ni preuve de délégation métier au plugin. |

Commande : `pnpm exec vitest run server/src/microvac/publications/loader-lifecycle.test.ts server/src/microvac/publications/routes.test.ts server/src/microvac/publications/transaction-rollback.test.ts --reporter=default` : 35 tests passés (6 Loader, 26 HTTP, 3 service), PostgreSQL embarqué. Le test de rollback crée un trigger dans la base de test et le retire ; une URL externe doit désigner une base dédiée se terminant par `_test`, jamais une base de production.

## MON-1944 — décision finale, sans 4e cycle

MON-1945 (fusionné, PR #444 + #446, revue sécurité Miki favorable MON-2005) a fermé le constat « activation falsifiable » : `publicationsPort()` (`server/src/microvac/publications/port.ts`) ne rend `activate()` qu'à la fibre que le `Loader` Cordis du kernel a lui-même créée pour `@microvac/plugin-publications`, vérifiée par identité d'objet contre l'`EntryTree` du loader — pas par un nom auto-déclaré. C'est la seule capacité que le plugin reçoit du port ; elle n'inclut aucune mutation.

Décision d'architecture (ma responsabilité technique, pas un 4e cycle sur le même contrat candidat) : le modèle « le desk du plugin exécute la transition via une capacité fournie par l'hôte » proposé plus haut est rejeté définitivement, pas seulement reporté. Les trois cycles ont montré qu'il ne peut pas satisfaire à la fois « le calcul métier appartient au plugin » et « aucune capacité de mutation arbitraire » :
- **Garde incohérent (cycle 3, §50)** et **exécution/versions (cycle 3, §51)** ne se posent que si une sortie ou une exécution venant d'un module plugin séparé est validée après coup. Le contrat retenu n'a pas cette forme : `transition()` (`port.ts`) importe `startValidation`/`approvePhase`/… directement depuis `@paperclipai/shared` et les exécute lui-même, dans la transaction verrouillée, sur une copie de l'état lu sous `for("update")`. Il n'existe qu'une seule machine à états, jamais une sortie de plugin à filtrer ni une identité de version de paquet à vérifier.
- MON-1945 a sécurisé l'autorité de cycle de vie du plugin (démarrer/arrêter ses routes et son scan). Elle ne remplace pas l'exécution de la règle métier depuis le plugin demandée par MON-1944 ; cette opération verticale n'est pas livrée.

Ce que cette tranche (MON-1944) ferme en plus, sans rouvrir le modèle de desk :
- **Audit et erreurs (cycle 3, §52), publication avant commit.** `recordActivity` appelait `logActivity` sans tampon post-commit : `logActivity` publie alors l'événement live/plugin de façon synchrone, avant que la transaction englobante n'ait validé son `UPDATE`. Chaque mutation transactionnelle (`create`, `transition`, `recordOutcome`, `setScheduledDate`, `updateContent`) passe désormais un tableau `postCommitPublications` à `recordActivity`/`logActivity` et ne le vide (`publishPostCommit`, chaque échec capturé et journalisé, jamais remonté ni retenté) qu'une fois son `await db.transaction(...)` résolu — même schéma que `server/src/services/github-connection-events.ts`. Preuve rouge→vert : `server/src/microvac/publications/post-commit-publish.test.ts` (rouge confirmé en repassant `recordActivity` sans tampon dans `transition()`, vert après restauration).
- **Concurrence, version obsolète, inter-company, désactivation périmée** : déjà couverts et verts avant cette tranche (`routes.test.ts` « concurrent version race », « cross-company reads and writes », « publication_version_conflict » ; `authority.test.ts` « stale deactivation »). Pas de nouveau test requis.
- `instanceof InvalidPublicationTransitionError` reste fiable ici : aucune seconde copie de `@paperclipai/shared` n'est chargée dans ce chemin (import statique unique, pas de desk chargé dynamiquement par le loader de plugins) — le risque signalé au cycle 1/3 ne s'applique qu'au modèle rejeté ci-dessus.

Pas de revue sécurité indépendante supplémentaire déclenchée : cette tranche ne déplace aucune frontière d'autorisation (acteurs, portée company, garde) — elle corrige un ordonnancement de publication d'événement et documente une décision d'architecture déjà couverte par la revue de MON-1945.
