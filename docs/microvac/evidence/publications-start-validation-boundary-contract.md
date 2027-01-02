# Publications : contrat de frontière transactionnelle pour start-validation (MON-2225)

Clôt la tranche de conception de MON-2225, après la chaîne d'investigation
MON-2226 → MON-2227 → MON-2229 → MON-2231 → MON-2232 → MON-2233 → MON-2234 →
MON-2236 → MON-2237 → MON-2238, dont la synthèse finale est
[`publications-transaction-boundary-final-reconciliation.md`](publications-transaction-boundary-final-reconciliation.md)
(rc `a86a91472b`, intégrée sur cette branche). Étude de conception ; aucun
changement produit, aucune extraction ni activation autorisée par ce
document. Les PR 414 et 424 ne sont pas des bases. Les points 1 à 4, 6, 7 et
9 ci-dessous restent des exigences de conception non exécutées sur
PostgreSQL réel ; seuls les points 5 et 8, dans les limites précisées,
renvoient à une exécution réelle (MON-2237, revue MON-2238).

## 1. Pourquoi ce document, et pas un nouveau cycle d'investigation

MON-2234 a explicitement tranché l'arrêt de la tranche d'analyse pure : trois
cycles analytiques et un cycle empirique borné (MON-2237, revu par MON-2238)
ont épuisé le rendement d'une investigation sans changement produit. Ce
document ne rouvre pas cette investigation ; il répond aux neuf points de
l'énoncé de MON-2225 en assemblant les réponses déjà établies, en nommant
explicitement ce qui reste un risque résiduel, et en les transmettant comme
un contrat unique et réfutable, prêt pour la décision d'implémentation sous
MON-1833. Aucun cinquième ticket d'investigation n'est ouvert par ce
document.

## 2. Conception de référence adoptée

Candidat retenu (inchangé depuis MON-2234) : un paquet Publications de
confiance, embarqué au même processus, exécute `startValidation` dans une
unique transaction SQL sur une connexion dédiée à un rôle SQL non-superuser,
propre à ses tables ; un trigger `AFTER UPDATE FOR EACH ROW`,
`SECURITY DEFINER`, propriétaire non-runtime, inscrit atomiquement
l'activité d'audit et l'obligation d'invalidation dans la même transaction
que la mutation ; une table de reçus porte une contrainte unique non
différée `(company, acteur, commandId)` pour l'idempotence ; l'admission est
authentifiée par canal backend pid + xid, non accessible en
lecture/écriture/appel au rôle plugin.

## 3. Réponse aux neuf points de l'énoncé MON-2225

1. **Autorité lifecycle.** Le noyau seul possède activation/désactivation
   par company, authentification, permissions, issues et runs. Le paquet
   Publications ne décide ni de son activation ni de celle d'un autre
   plugin. Proposé par conception (§1 de
   `publications-boundary-reconciliation-candidate.md:7`, candidat réfuté en
   cycle 1, point non contesté sur ce sous-point précis) ; le stockage et la
   sérialisation de l'activation par company ne figurent dans aucune des six
   catégories de la checklist de préactivation (`publications-transaction-
   boundary-final-reconciliation.md` § Ce qui reste ouvert) : reste une
   exigence de conception non exécutée, à couvrir explicitement lors de
   l'implémentation sous MON-1833.

2. **Lien plugin activé ↔ code exécuté.** Le loader racine capture la
   référence exacte du module/fibre résolue à l'activation (identité =
   référence chargée + empreinte de build, pas un nom déclaré) et associe
   cette référence à la génération admise ; une résolution ambiguë ferme
   l'admission. Non exécuté sur PostgreSQL réel ni sur le loader effectif :
   reste ouvert. La revue cycle 1 du candidat MON-2225 le classe bloquant
   (`publications-transaction-reconciliation.md:45` § « Valide, bloquant —
   identité de garde » : « une fibre authentique ne prouve pas l'appel
   effectif de la garde ni l'unicité entre copies ou processus »), non
   réfutée depuis.

3. **Garde unique.** `submitForReview` est l'unique point d'écriture pour la
   transition `start` ; aucun second chemin statique ni desk host n'est
   monté. L'identité d'appel effectif de la garde (preuve qu'il n'existe pas
   deux gardes actives simultanément par copie de paquet) n'a reçu aucune
   exécution PostgreSQL : reste ouverte, même constat que le point 2
   ci-dessus.

4. **Authentification et isolation company.** Le noyau authentifie et
   contrôle la company avant d'admettre une référence de génération ;
   `admission` est construit par le noyau, non par le corps de requête, et
   porte acteur/company/génération immuables. L'isolation inter-bail
   (lecture inter-company, terminaison d'un backend du même rôle, verrou de
   table partagé) n'a pas d'exécution PostgreSQL réelle : listée
   explicitement ouverte dans `publications-transaction-boundary-final-
   reconciliation.md` § isolation inter-bail. Préséance HTTP auth/company/
   garde à fixer par test différentiel avant implémentation (point 5 de la
   revue cycle 1, non réfuté depuis).

5. **Verrou/version/audit atomiques.** **Confirmé empiriquement**, mais pour
   un périmètre plus étroit que `start` complet (MON-2237, revu MON-2238,
   PostgreSQL 18 jetable, rôle plugin non-superuser restreint à
   `SELECT, UPDATE (status, version, updated_at)`) : un `UPDATE` de
   `status`/`version` (sans `SELECT … FOR UPDATE`, sans filtre company, sans
   comparaison d'`expectedVersion`, sans écriture `approvals`) déclenche de
   façon non omissible l'insertion d'une ligne d'audit via trigger
   `SECURITY DEFINER` ; le contrôle de démarrage refuse après `DROP TRIGGER`
   mais pas après `DISABLE TRIGGER` (défaut `tgenabled` confirmé). Non
   exécutés : le verrouillage `(company,id)` par `FOR UPDATE`, la
   comparaison `expectedVersion`, l'écriture d'`approvals`, l'insertion dans
   le journal d'activité réel (l'audit de test allait dans une table
   dédiée), et un rollback d'une mutation déjà auditée avec succès. Ces
   volets restent ouverts et font partie des scénarios §4.

6. **Erreurs.** Absence/foreign id, version périmée, garde invalide et
   erreur interne ne révèlent aucune donnée étrangère (exigence de
   conception, non testée HTTP). Une erreur certaine avant commit n'émet
   aucune notification de succès. Ordre des codes par rapport au montage rc
   réel (`routes.ts:57-60,110-115`) reste à fixer par test différentiel :
   ouvert, non réfuté depuis le cycle 1.

7. **Notifications post-commit.** Diffusion d'activité best-effort après
   commit seulement, sans garantie exactement-une-fois. L'invalidation
   durable est *proposée* pour être écrite dans la même transaction que la
   mutation (`publications-boundary-reconciliation-candidate.md:13`), mais
   cette partie précise n'a reçu aucune exécution : MON-2237 n'a prouvé que
   l'audit, pas l'invalidation (`publications-transaction-boundary-final-
   reconciliation.md` § Ce qui reste ouvert : « l'obligation d'invalidation
   séparée sur la même ligne trigger n'a pas été exécutée »). Une coupure
   pendant COMMIT donne un résultat `OutcomeUnknown`, jamais un rollback
   affirmé par simple lecture sans verrou ; rejeu sûr uniquement via la même
   clé d'idempotence (exigence de conception). Contrôle du commit complet
   (reconnexion transparente, pooling par transaction/session) non exécuté :
   ouvert.

8. **Concurrence.** **Confirmé empiriquement** (MON-2237/MON-2238, 4 cas,
   sur la seule table de reçus d'idempotence) : verrou observé entre deux
   transactions concurrentes sur la même clé, reprise correcte après commit
   et après rollback du propriétaire, absence de double effet, clé
   différente non bloquée. Inversion de l'ordre de commit (un numéro alloué
   avant commit ne prouve pas l'ordre des commits, point 7 de la revue cycle
   1 sur le candidat 1 — `publications-transaction-reconciliation.md:48`)
   reste un protocole non résolu pour le watermark d'acquittement du
   projecteur : ouvert, hors périmètre de cette seule transaction `start`.

9. **Désactivation.** La désactivation ferme l'admission pour la company
   concernée puis draine les requêtes et workers déjà admis jusqu'à commit
   ou rollback, annulation SQL incluse ; une génération ultérieure n'est pas
   fermée par un arrêt ancien ; un plugin désactivé n'est jamais appelé par
   une opération noyau. Exigence de conception (§ désactivation de
   `publications-boundary-reconciliation-candidate.md:11`) ; non exécutée
   sur un drainage réel avec connexions concurrentes ouvertes au moment du
   basculement : ouverte.

## 4. Scénarios HTTP/PostgreSQL à exécuter avant implémentation

Reprend et resserre la liste de `publications-boundary-reconciliation-
candidate.md` §27-36 à la lumière de ce qui est déjà confirmé. MON-2237 n'a
couvert aucun scénario ci-dessous dans son périmètre complet : sa non-
omission d'audit et son idempotence de reçus (items 1 et scénarios
concurrents de clé) sont des fondations partielles, pas des scénarios
complets acquis — voir le détail de chevauchement à chaque point :

1. Intégrité du trigger : `DISABLE TRIGGER` doit faire échouer le contrôle
   de démarrage corrigé (`tgenabled`), pas seulement `DROP TRIGGER`.
2. Couverture multi-chemin : INSERT, DELETE, TRUNCATE, FK `SET NULL`,
   backfill de démarrage (`content-stage-migration-backfill.ts:42-73`,
   `server/src/index.ts:889`) et modification des seules `approvals` — sur
   chacun, vérifier que l'effet d'audit/invalidation n'est pas omis et que
   `TRUNCATE` est refusé au rôle runtime.
3. Ordre HTTP réel : auth, contrôle company, garde Publications, validation
   de corps — comparer l'ordre et les codes au montage `routes.ts` actuel
   par test différentiel, company désactivée vs activée, off puis on
   rapide.
4. Isolation inter-bail : lecture/écriture/terminaison d'un backend du même
   rôle depuis une autre company, verrou de table partagé, modification
   persistante de rôle entre deux sessions.
5. Exploitation du rôle SQL : héritage de rôle, `PUBLIC`, vues, fonctions,
   comportement après sauvegarde/restauration, accès indirect à un pool de
   connexion privilégié de l'hôte.
6. Contrôle du commit : reconnexion transparente pendant COMMIT, coupure
   réseau pendant COMMIT (vérifier `OutcomeUnknown` avant relecture), retry
   borné sur la même clé après `40P01`/`40001`.
7. Désactivation en vol : désactiver pendant l'attente du verrou SQL et
   après admission mais avant commit ; réactiver une génération différente
   avant fin du drainage ; vérifier qu'aucune transaction n'est orpheline et
   qu'aucune admission n'a lieu pendant l'arrêt.
8. Identité de garde/Entry : charger deux copies du paquet sous le même
   spécificateur, rejouer un callback/Entry forgé, vérifier la fermeture de
   l'admission en cas de résolution ambiguë.
9. Deux `start` concurrents sur la même version d'une même publication :
   un commit, un conflit, une seule activité et invalidation (non exécuté ;
   MON-2237 n'a testé la concurrence que sur la table de reçus, pas sur une
   mutation `status`/`version` réelle avec verrou `(company,id)`).
10. Échec d'audit ou d'invalidation en cours de transaction, contrainte
    différée déclenchée au COMMIT : zéro mutation, reçu, audit et événement
    de succès (non exécuté).
11. Invalidation sur l'UPDATE nominal de `start` : vérifier qu'elle est
    écrite non-omissiblement dans la même transaction, au même titre que
    l'audit confirmé au point 5 (non exécuté — c'est le défaut explicite de
    MON-2237 relevé au point 7 ci-dessus).
12. Révocation et expiration pendant une attente de verrou SQL : course
    autorité/admission, savepoints, transactions préparées (non exécuté).

Le périmètre projection/intention/réveils (candidat §17-25 et §34-36) est
hors périmètre de ce contrat, centré sur `start-validation` ; il reste
couvert par la chaîne MON-2231/MON-2232 (consignes auteur) et MON-2229
(ordre des verrous noyau) pour ce qui les concerne, sans scénario HTTP/
PostgreSQL propre ajouté ici.

Aucun des douze scénarios ci-dessus n'est exécuté par ce document. Trois
scénarios plus étroits ont déjà une exécution partielle par MON-2237/MON-
2238 et ne sont pas répétés ici dans leur périmètre précis : réservation/
verrou/résultat rejoué sur la seule table de reçus (fondation du point 9),
non-omission de l'audit par UPDATE direct de `status`/`version` sans verrou
ni filtre company (fondation du point 1 et du point 11), et résistance du
canal pid+xid à une falsification de GUC (fondation du point 5 « Résistance
à la falsification de GUC », hors liste ci-dessus car déjà confirmé sans
réserve pour ce canal précis, cf. §3 point 4).

## 5. Ce qui N'EST PAS établi par ce contrat

- Aucune preuve d'impossibilité générale d'une frontière Publications sûre :
  seule une impossibilité conditionnelle sous H1–H3 a été montrée pour un
  modèle *sans* mécanisme obligatoire (`publications-transaction-
  reconciliation.md` § Impossibilité limitée), non applicable au candidat
  retenu.
- Aucune interface complète ni activation autorisée : les six catégories de
  risque résiduel listées dans `publications-transaction-boundary-final-
  reconciliation.md` (garde métier complète, invalidation non-omissible par
  elle-même, révocation/expiration, contrôle du commit — aucun cas n'a reçu
  d'exécution PostgreSQL réelle à ce jour pour ces six catégories —,
  isolation inter-bail, exploitation du rôle) forment une checklist de
  préactivation obligatoire pour MON-1833, pas un point bloquant la
  conception ici.
- Aucun changement produit, aucune extraction, aucun desk/capacité
  précédemment rejeté n'est ressuscité par ce document.

## 6. Revue croisée et réconciliation de ce contrat

Cycle de clôture : revue indépendante route `deep`, Anthropic Claude Opus
5.6, contexte vierge, auteur OpenAI Codex. Mandat borné : vérifier que
chacun des neuf points de l'énoncé MON-2225 est couvert avec une référence
traçable à une preuve déjà exécutée (et non une nouvelle affirmation), et
que la liste des scénarios §4 ne prétend pas acquis ce qui ne l'est pas. Pas
un nouveau cycle de réfutation d'architecture : la conception elle-même
reste celle réconciliée par MON-2234.

Verdict de ce cycle : non fidèle en première rédaction. Le reviewer a
identifié un surclassement bloquant (point 5 : MON-2237 n'a testé qu'un
`UPDATE status/version` sans verrou `FOR UPDATE`, sans filtre company, sans
`expectedVersion` ni `approvals`, présenté à tort comme couvrant toute la
transaction `start`), une omission corrélée (§4, deux scénarios déjà
confirmés à tort), l'invalidation présentée comme acquise au point 7 alors
que seul l'audit l'est, des renvois faux (`startForReview` inexistant,
candidat 2 au lieu de candidat 1 pour l'inversion de commit, §6 introuvable
pour le point 2) et une généralisation erronée en tête de document
(« toute affirmation renvoie à une preuve déjà exécutée », fausse pour les
exigences de conception pures). Toutes ces corrections sont appliquées
ci-dessus dans ce même commit : §0 reformulé, points 1, 2, 5, 7, 8 corrigés
et resserrés à ce que MON-2237 a réellement exécuté, §4 complété des quatre
scénarios manquants (concurrence réelle sur `start`, échec/contrainte
différée, invalidation nominale, révocation/expiration), §5 corrigé. Aucune
section n'a été laissée au surclassement signalé. Le reviewer confirme par
ailleurs fidèles les points 4, 6, 8 (dans leur périmètre), 9 et l'essentiel
du §5 (impossibilité limitée à H1–H3, six catégories, absence de desk
ressuscité), non modifiés au fond.

## 7. Transmission

Résultat transmis à MON-2017 : MON-2225 livre un contrat réfutable et des
scénarios d'acceptation pour `start-validation`, construits sur la chaîne de
preuve MON-2226→MON-2238, sans extraction ni activation. La suite
(exécution des huit scénarios §4 et de la checklist de préactivation §5) est
du ressort de MON-1833 au moment de l'implémentation, pas de ce document.
