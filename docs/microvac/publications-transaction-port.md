# Publications : tranche transactionnelle du desk

Statut : proposition de travail, non implémentée et non approuvée pour livraison.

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
