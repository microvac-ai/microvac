# Publications : exécution empirique trigger / idempotence (MON-2237)

MON-2237, suite de MON-2234 (PR 553, réfutée) et MON-2236 (PR 554, réfutée).
Étude avec exécution réelle, aucun changement produit : le trigger, le rôle
plugin et la table d'admission ci-dessous n'existent que sur le cluster
jetable décrit plus bas et ne sont proposés nulle part comme migration rc.
Périmètre strictement borné aux trois scénarios demandés par l'issue ; ne
tranche ni la garde métier complète, ni l'invalidation multi-chemin, ni
l'isolation inter-bail, qui restent ouvertes.

## Environnement jetable (réel, pas un objet synthétique)

- Image : `postgres:18`, digest `sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc`.
- Serveur : `PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5)`, conteneur Docker jetable
  `mon2237-pg`, détruit après cette exécution (sortie brute conservée ci-dessous).
- Base : migrations produit du paquet distribué appliquées via
  `pnpm --filter @paperclipai/db run migrate` (paquet réel, pas un schéma
  synthétique). Le compte exact des migrations appliquées n'a pas été
  capturé dans la sortie brute jointe à cette exécution ; affirmation
  retirée faute de trace (revue croisée MON-2238).
- Base du code : commit `4a2d2ad65d69aa6e5ade5a48492b38e95b239fcd` (HEAD de cette
  branche au moment de l'exécution).
- Rôles : `postgres` (superutilisateur, hôte/migration) ; `mon2237_owner`
  (`NOLOGIN`, non-superuser, propriétaire des objets de garde, distinct du
  runtime) ; `mon2237_plugin` (`LOGIN`, non-superuser, `NOCREATEDB`,
  `NOCREATEROLE`, `NOBYPASSRLS`, `NOREPLICATION`) — confirmé par
  `pg_roles` (sortie brute `mon-2237-raw/00-setup-output.txt`).
- Isolation : `READ COMMITTED` (défaut de session PostgreSQL, non modifié
  par les scripts). Non vérifiée explicitement par `SHOW
  transaction_isolation` dans la sortie brute jointe ; affirmation
  "testée" retirée faute de trace (revue croisée MON-2238) — il s'agit du
  défaut de session, pas d'une valeur observée par requête.
- Deux connexions physiques au moins : chaque session des scripts scénario 2
  et 3 est un processus `psql` distinct (`docker exec -i ... psql`), donc une
  connexion physique séparée, pas un pool logique partagé.
- Scripts exécutés, sortie brute jointe sous `docs/microvac/evidence/mon-2237-raw/` :
  `mon-2237-setup.sql` (§ objets de garde), `mon-2237-scenario1-trigger.sql`,
  `mon-2237-scenario2-idempotency.py`, `mon-2237-scenario3-guc-forgery.sql`.

Privilèges du rôle plugin vérifiés par requête (pas affirmés) :
`has_table_privilege('mon2237_plugin','mon2237_core.audit_test','SELECT') = f`,
`...'mon2237_core.admission','SELECT') = f`, `...'INSERT') = f`,
`has_function_privilege('mon2237_plugin','mon2237_core.admit(text,uuid)','EXECUTE') = f`.
Le rôle ne possède que `SELECT, UPDATE (status, version, updated_at)` sur
`public.publications` (table réelle du paquet) et `SELECT, INSERT, UPDATE`
sur `mon2237_core.idempotency_receipts`.

## Scénario 1 — trigger AFTER UPDATE FOR EACH ROW, SECURITY DEFINER, propriétaire non-runtime

Candidat : trigger sur `public.publications` (table produit réelle du paquet
distribué), fonction `SECURITY DEFINER` `search_path` fixe, propriétaire
`mon2237_owner` (non-runtime, `GRANT TRIGGER` explicite requis pour
l'installer). L'échec initial par défaut (avant `GRANT`) n'a pas été
capturé dans la sortie brute jointe ; affirmation retirée faute de trace
(revue croisée MON-2238) — seul l'état après `GRANT` (scénarios 1-A/1-B/1-C)
est prouvé par la sortie brute.

**1-A — Muter le code applicatif (retirer l'appel explicite d'audit).**
Le plugin exécute uniquement `UPDATE publications SET status=...` sans
aucun appel à une fonction d'audit. Résultat réel : le trigger insère
malgré tout la ligne d'audit (`scenario1-A PASSED: trigger inserted the
audit row with zero explicit app-level audit call (n=1)`). **Confirmé.**

**1-B — Désactiver/retirer le trigger dans une copie de migration de test,
confirmer le refus de démarrage.**
Deux sous-cas exécutés, résultat différent, tous deux réels :
- `ALTER TABLE ... DISABLE TRIGGER` : le trigger reste présent dans
  `pg_trigger` (`tgenabled='D'`) ; un contrôle d'intégrité qui se contente de
  vérifier la présence de la ligne catalogue ne détecte pas la désactivation
  (`scenario1-B note: ... disabling hides the row differently from dropping
  it`). **Constat non résolu du candidat** : une désactivation simple n'est
  pas équivalente à une suppression pour ce type de contrôle ; le contrôle
  d'intégrité doit vérifier `tgenabled`, pas seulement l'existence de la ligne.
- `DROP TRIGGER` (retrait réel, le cas décrit par l'issue) : le contrôle
  d'intégrité (`mon2237_core.check_trigger_present()`) lève une exception et
  refuse de continuer (`scenario1-B PASSED: startup integrity check raised
  and refused to proceed`). **Confirmé** pour le cas « trigger retiré » ;
  **réfuté en l'état** pour le cas « trigger seulement désactivé » si le
  contrôle ne teste que la présence catalogue — à corriger avant
  d'implémenter un contrôle de démarrage réel.

**1-C (extra, dérivé du point 2 de la matrice réconciliée) — sans admission,
zéro mutation.**
Le plugin tente la mutation sans qu'aucune admission n'existe pour sa
transaction (pas de GUC, pas de fonction appelée) : le trigger refuse,
aucune ligne n'est modifiée (`status` reste `in_review`, `version` reste `2`
après `ROLLBACK`). **Confirmé** : le trigger seul, sans canal d'attribution,
bloque la mutation plutôt que de l'autoriser silencieusement.

**Verdict scénario 1 : partiellement confirmé.** L'insertion automatique de
l'effet d'audit malgré un code applicatif muté est confirmée empiriquement.
Le refus de démarrage après retrait du trigger est confirmé. La détection
d'une simple désactivation (par opposition à un retrait) n'est pas assurée
par un contrôle de présence catalogue naïf — point à corriger, non une
réfutation générale du mécanisme trigger.

## Scénario 2 — réservation de clé d'idempotence (company, actor, commandId)

Table réelle `mon2237_core.idempotency_receipts`, contrainte unique non
différée `(company_id, actor, command_id)`, canonique comparé en `jsonb`
(pas seulement un hash), `INSERT ... ON CONFLICT DO NOTHING` puis lecture
séparée, conformément au protocole décrit dans
`publications-transaction-reconciliation.md:25`.

- **Deux transactions concurrentes, même clé, mêmes paramètres** : la
  seconde session bloque réellement pendant que la première détient la
  ligne non commitée (`1b_concurrent_same_key_blocked: observed`, attente
  constatée via `pg_blocking_pids`, pas supposée). Après `COMMIT` de la
  première, la seconde reprend avec le résultat durable
  (`1c_after_commit_resume: cmd-same-commit|t|succeeded`) ; une seule ligne
  existe, un seul effet (`1d_single_row_no_double_effect: rows=1
  status=succeeded|2`). **Confirmé.**
- **Même clé, paramètres différents** : conflit détecté par comparaison du
  canonique (`2_key_conflict_different_params: cmd-same-commit|f|succeeded`,
  `same_params=false`) ; aucune ligne supplémentaire créée. La décision de
  rejet (`KeyConflict`) reste une politique applicative à appliquer sur ce
  résultat — la contrainte SQL seule ne rejette pas l'écriture, elle
  identifie le conflit, exactement comme décrit dans le candidat analytique
  (non un automatisme SQL). **Confirmé pour la détection, ouvert pour la
  politique de rejet — conforme à la matrice, pas un écart.**
- **Clé différente** : réussite indépendante, aucun blocage observé
  (`3_different_key_independent: cmd-different-key|t|pending`). **Confirmé.**
- **Reprise après rollback** : une deuxième paire de sessions bloque de la
  même façon sur une clé distincte ; après `ROLLBACK` du détenteur, la
  session en attente reprend la main et acquiert la clé
  (`4b_after_rollback_resume: cmd-same-rollback|t|pending`), un seul effet
  final (`4c_single_effect_after_rollback_retry: rows=1`). **Confirmé.**

**Verdict scénario 2 : confirmé.** Verrou, reprise après commit, reprise
après rollback et absence de double effet sont tous les quatre observés sur
le cluster réel, avec comparaison canonique typée (pas un hash).

## Scénario 3 — falsification du contexte d'acteur via GUC SQL arbitraire

- **3a.** Un garde hypothétique qui lirait `current_setting()` serait
  entièrement forgeable par le rôle plugin : `SET mon2237.actor =
  'forged-ceo'` puis lecture renvoie `forged-ceo` sans aucun contrôle
  serveur (`plugin_controls_this_guc_freely: forged-ceo`). **Confirme le
  constat des deux documents précédents : un GUC libre est insuffisant.**
- **3b.** Le candidat retenu ici n'utilise aucun GUC : le plugin tente trois
  voies de contournement réelles, toutes refusées par le moteur (pas par une
  simple convention applicative) :
  - appel direct de la fonction `admit()` : `permission denied for function
    admit` (`scenario3a PASSED`) ;
  - écriture directe dans `mon2237_core.admission` : `permission denied for
    table admission` (`scenario3b PASSED`) ;
  - lecture directe de `mon2237_core.admission` : `permission denied for
    table admission` (`scenario3c PASSED`).
  Avec le GUC forgé toujours actif mais aucune admission réelle, la mutation
  est tentée et rejetée par le trigger
  (`scenario3d PASSED: forged GUC alone was ignored, mutation refused`) ;
  zéro ligne d'audit créée, `publications.status/version` inchangés après
  `ROLLBACK`. **Confirmé.**

**Verdict scénario 3 : confirmé** pour le candidat retenu (admission par
backend pid + xid, canal non accessible en lecture/écriture/appel au rôle
plugin) : la falsification de GUC est possible mais sans effet, parce que le
mécanisme ne s'appuie sur aucun GUC. Ceci ne couvre pas les autres canaux de
contournement listés comme ouverts dans
`publications-authenticated-transaction-context.md:45` (héritage de rôle,
`PUBLIC`, vues, fonctions, sauvegarde/restauration) : hors périmètre de
cette tranche, non testés ici.

## Limites explicites de cette exécution

- Un seul backend/xid par transaction a été testé ; les cas pooling,
  réutilisation de PID, transactions préparées et reconnexion transparente
  (ouverts dans `publications-authenticated-transaction-context.md` § Durée
  de vie) ne sont pas couverts ici.
- La garde métier complète (quelles transitions sont autorisées), la
  couverture d'invalidation multi-chemin (INSERT/DELETE/TRUNCATE/FK/backfill)
  et l'isolation inter-bail restent des propriétés ouvertes, explicitement
  hors périmètre de cette tranche (voir l'issue).
- Aucune mesure de performance sous charge ; uniquement correction
  fonctionnelle observée.
- Le rôle `postgres` utilisé ici comme hôte de confiance est superutilisateur
  sur ce cluster jetable ; la question de l'accès effectif d'un plugin
  in-process aux identifiants du pool privilégié du serveur réel, soulevée
  par les deux documents précédents, n'est pas retestée ici.

## Revue croisée indépendante

Rendue (MON-2238, Miki — Reviewer QA et fiabilité, contexte vierge,
comparaison ligne à ligne scripts/sortie brute). Verdict : les 3 scénarios
sont confirmés fidèles à la sortie brute (aucune contradiction trouvée,
absence de changement produit confirmée par `git diff --name-only`). Trois
affirmations non tracées ont été relevées dans la section "Environnement
jetable" (compte de migrations, isolation "testée", échec initial avant
`GRANT`) : retirées de ce document ci-dessus (ce commit), faute de sortie
brute les justifiant. Aucun des trois verdicts de scénario n'a été modifié
par cette correction.

## Transmission à MON-2234

Verdicts par scénario ci-dessus (1 partiellement confirmé, 2 confirmé,
3 confirmé pour le périmètre testé) à reporter sur MON-2234 une fois la
revue croisée rendue.
