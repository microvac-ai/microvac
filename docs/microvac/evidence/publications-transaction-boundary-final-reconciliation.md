# Publications : réconciliation finale de la frontière transactionnelle (MON-2234)

Clôt la chaîne MON-2233 → MON-2234 → MON-2236 → MON-2237. Étude de
conception, aucun changement produit sur rc dans ce document ni dans les
trois précédents. Synthétise : [candidat 1, réfuté](publications-transaction-reconciliation.md)
(PR 553), [candidat 2, réfuté en l'état](publications-authenticated-transaction-context.md)
(PR 554), [exécution empirique MON-2237](mon-2237-empirical-results.md) (PR 557).

## Ce qui est établi (preuve, pas affirmation)

Empiriquement, sur cluster PostgreSQL 18 jetable réel, migrations et paquet
distribué réels, rôle plugin non-superuser distinct (MON-2237) :

1. **Non-omission de l'effet d'audit** : un trigger `AFTER UPDATE FOR EACH
   ROW`, `SECURITY DEFINER`, propriétaire non-runtime, insère l'effet même
   quand le code applicatif mute et retire tout appel explicite d'audit.
   **Confirmé.**
2. **Refus de démarrage après retrait du trigger** : un contrôle d'intégrité
   au démarrage qui vérifie la présence catalogue refuse de continuer si le
   trigger est `DROP`. **Confirmé pour DROP.** **Défaut identifié et à
   corriger avant toute implémentation** : ce même contrôle ne détecte pas
   un `DISABLE TRIGGER` (la ligne catalogue reste présente,
   `tgenabled='D'`) ; le contrôle de démarrage doit vérifier `tgenabled`,
   pas seulement l'existence de la ligne. Ceci est une correction de
   conception actionnable, pas un point ouvert indéfiniment.
3. **Idempotence concurrente** : réservation `(company, actor, commandId)`
   par contrainte unique non différée, comparaison canonique typée (pas un
   hash) ; verrou observé entre transactions concurrentes sur même clé,
   reprise correcte après commit et après rollback, absence de double
   effet, clé différente non bloquée. **Confirmé**, les quatre cas.
4. **Résistance à la falsification de GUC pour le canal retenu** : le
   candidat n'admet pas via un GUC ; falsifier un GUC arbitraire n'a aucun
   effet sur un canal d'admission par backend pid + xid, non accessible en
   lecture/écriture/appel au rôle plugin. **Confirmé** pour ce canal
   précis ; ne couvre pas héritage de rôle, `PUBLIC`, vues, fonctions,
   sauvegarde/restauration (listés ouverts ci-dessous).

## Ce qui reste ouvert — non réfuté, non confirmé

Ouvert par la revue croisée MON-2236 (items 1–7, `publications-authenticated-
transaction-context.md:31-37`) et les limites explicites de MON-2237
(`mon-2237-empirical-results.md:164-179`) :

- Garde métier complète : quelles transitions sont autorisées par chemin
  (INSERT/DELETE/TRUNCATE/FK/backfill), au-delà du seul UPDATE testé.
- Invalidation non-omissible *par elle-même* : MON-2237 n'a prouvé que
  l'audit ; l'obligation d'invalidation séparée sur la même ligne trigger
  n'a pas été exécutée.
- Révocation/expiration : course autorité/admission, savepoints, `now()`
  figé, transactions préparées, timeout non fiable côté plugin.
- Contrôle du commit : reconnexion transparente, coupure pendant COMMIT
  (`OutcomeUnknown`), pooling par transaction/session.
- Isolation inter-bail : lecture inter-company, observation/terminaison
  d'un autre backend du même rôle, verrou de table, modification
  persistante de rôle.
- Exploitation : héritage de rôle, `PUBLIC`, vues, fonctions, comportement
  après sauvegarde/restauration, pooling applicatif, saturation de pool.

Ces six catégories n'ont reçu **aucune exécution PostgreSQL réelle** à ce
jour ; les deux candidats analytiques ont été réfutés sur ces points sans
qu'une correction empiriquement vérifiée leur soit apportée.

## Verdict

Ni une interface complète, ni une impossibilité générale ne sont établies.
L'impossibilité conditionnelle publiée dans
`publications-transaction-reconciliation.md:35-37` reste valable
**seulement** sous les hypothèses H1–H3 qui y sont énoncées (aucun
mécanisme obligatoire, seuls des appels applicatifs explicites, omission
possible sans bloquer COMMIT) ; elle ne s'applique pas au candidat
trigger, qui les contredit précisément et a commencé à être validé
empiriquement sur ses trois premières propriétés.

## Décision : arrêt de la tranche d'analyse, pas abandon du candidat

Trois cycles analytiques (MON-2234, MON-2236) et un cycle empirique borné
(MON-2237) ont épuisé le rendement raisonnable d'une investigation sans
changement produit : chaque tranche supplémentaire découpe un sous-
ensemble plus étroit de la même matrice de tests déjà écrite
(`publications-transaction-reconciliation.md:59-69`,
`publications-authenticated-transaction-context.md:41-50`) sans qu'un
changement produit existe pour justifier la prochaine itération. Je
tranche : ne pas ouvrir de cinquième ticket d'investigation pure.

- Le candidat « trigger `SECURITY DEFINER` + reçus d'idempotence +
  admission par backend pid/xid » est la conception de référence à
  reprendre si et quand MON-1833 (Publications en plugin activable)
  repasse en implémentation. Il n'est ni rejeté ni approuvé pour
  activation : il porte un résidu de risque documenté ci-dessus.
- Les six catégories ouvertes ci-dessus deviennent une checklist de
  préactivation obligatoire, à valider sur le paquet et les migrations
  réels au moment de l'implémentation (pas en amont sur un objet
  synthétique), avant toute activation par company. Le correctif du
  contrôle de démarrage (`tgenabled`) est à appliquer dans ce même travail
  d'implémentation.
- Aucun desk/capacité précédemment rejeté n'est ressuscité par cette
  décision.

## Revue croisée

Ce document réutilise sans modification les verdicts déjà revus de
manière croisée (MON-2234 cycle 1, MON-2236 cycle 1, MON-2237 × MON-2238)
; il n'introduit aucune nouvelle affirmation technique non revue, hormis
la décision d'arrêt ci-dessus, qui relève de l'arbitrage de priorité du
Lead Dev et non d'une affirmation technique à valider.

## Transmission

Verdict transmis à MON-2233 (préalable ciblé de cette chaîne) et au parent
MON-1833 (activation future de Publications en plugin) : candidat de
référence documenté ci-dessus, checklist de préactivation à exécuter à
l'implémentation, aucune action produit requise maintenant.
