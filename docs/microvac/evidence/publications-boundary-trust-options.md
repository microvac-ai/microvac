# Publications : frontière de confiance et obligations transactionnelles

MON-2225 — analyse complémentaire sur la base rc `cb8fd495574dc7a7f025a0aec09f7b186dd1274f` (MON-2227) et du candidat réfuté dans `../publications-start-validation-boundary.md`. Ce document ne valide aucune extraction. Les comportements cibles ci-dessous ne décrivent pas le code existant.

## Deux objectifs différents

1. **Correction de l'application de confiance.** Toute mutation autorisée de Publications doit appeler le garde métier unique, conserver les vérifications d'accès hôte et commettre ses effets et son audit ensemble. Un défaut applicatif accidentel reste possible : il faut empêcher les chemins d'écriture concurrents par architecture et tests, non prétendre qu'un type TypeScript constitue une protection SQL.
2. **Résistance à un code hostile.** Un autre plugin ou le paquet Publications compromis dans le même processus ne peut pas être considéré comme confiné par une interface : il peut disposer des imports et des credentials du processus. Une identité HTTP attestée dans une valeur JavaScript n'est pas infalsifiable face à ce modèle. Une isolation contre ce cas exige une frontière de processus et de credentials distincts, qui n'est ni existante ni demandée comme changement ici.

Le premier objectif ne prouve pas le second. Le second ne peut être exigé implicitement d'une application in-process de confiance. Les contrôles d'admission du cycle de vie restent nécessaires contre les chemins non autorisés dans leur modèle de menace établi par MON-2083 ; ils ne prouvent pas l'intégrité de tout code chargé.

## Options à comparer, sans autorisation d'implémenter

| Option | Autorité métier | Atomicité et audit | Limite décisive |
| --- | --- | --- | --- |
| A. Baseline actuelle | Hôte, pas le plugin | Transaction et audit existants pour `start-validation` ; comportement réel et lacunes de tâche selon les preuves précédentes. | Ne satisfait pas l'exécution métier par le plugin. |
| B. Module Publications embarqué de confiance, stockage propre et unité de travail hôte | Le paquet appelé par la génération admise exécute le garde unique ; ports noyau typés pour les effets noyau. | Une seule connexion et un commit commun sont nécessaires ; le propriétaire du tampon post-commit doit être unique. | Aucun mécanisme concret ne démontre à la fois stockage du plugin, participation des ports noyau à cette transaction, absence d'accès direct noyau et maintien des règles ADR 0044. Ni une connexion générique ni un callback SQL arbitraire ne sont une solution établie. |
| C. Fonction SQL de transition contrôlée | Fonction SQL, si elle impose les règles. | Mutation et audit peuvent partager un commit. | Recevoir le résultat de transition du plugin recrée le modèle de capacité rejeté ; recalculer la règle en SQL crée un second garde. Cette option ne satisfait pas le mandat sans nouvelle preuve. |
| D. Processus et rôle séparés | À spécifier. | À spécifier, y compris coordination des effets noyau. | Nouveau modèle opérationnel et frontière distribuée ; aucune transaction commune ou compatibilité n'est démontrée. Hors portée de cette étude sans conception distincte. |

B est une direction de recherche, pas une décision de livraison. L'interdiction d'UPDATE direct et le `SELECT FOR UPDATE` du même rôle ne peuvent pas être postulés simultanément : il faut soit prouver un mécanisme d'audit équivalent avec privilèges effectivement utilisables, soit abandonner cette exigence de protection SQL dans le modèle de code de confiance en documentant le risque. Le probe MON-2226 démontre explicitement qu'un UPDATE autorisé peut contourner la fonction d'audit. Aucun changement de privilèges déployés n'est autorisé par cette étude.

## Dépendance des tâches auteur : pas une simple ligne enfant

Le groupe est identifié par `(companyId, lotKey, effectiveAuthorId|null)`. Verdicts sur publications distinctes, resoumission, modification de contenu/source/lot, scan, réassignation d'issue source et opérations manuelles de tâche peuvent affecter sa projection. La proposition MON-2227 « groupe puis publications puis issue » est conditionnelle : les chemins noyau prenant déjà une issue en premier peuvent introduire un cycle. Le libellé antérieur « publication puis tâche » du candidat cycle 2 est retiré ; aucun ordre global n'est actuellement prouvé.

Avant de figer B, il faut inventorier les prises de verrous réelles et leurs transactions, choisir une convention de propriété des tâches lors de fermeture manuelle ou de désactivation, et couvrir le changement d'assigné de source. L'éligibilité fondée sur le dernier verdict reste elle-même contestée après édition de contenu. Une clôture automatique pendant un run et un réveil perdu après commit ne sont pas résolus par l'unicité de la tâche. Une outbox ou un mécanisme de réparation durable serait une nouvelle exigence à concevoir, pas une propriété de l'événement best-effort actuel.

## Obligations de preuve avant une frontière implémentable

- Définir les interfaces et la composition exactes : entrée du loader, génération admise, garde unique réellement exécuté par cette génération, ports accessibles, identité issue de l'hôte et propriétaire de la transaction ; l'authentification, l'ordre des erreurs et le contrôle company sont comparés au serveur rc réel.
- Expliquer comment la transaction partage atomiquement mutation plugin, opérations noyau et activité complète existante, sans accès direct du plugin aux tables noyau ni callback de transition arbitraire. Prouver le comportement des erreurs à l'écriture et au commit, le tampon post-commit et les droits des rôles effectivement employés ; distinguer rollback certain et résultat de commit inconnu.
- Spécifier les interleavings à deux connexions avec barrières, inspection des attentes et état complet : versions identiques, verdicts distincts du même groupe, scan contre soumission, changements de groupe et d'assigné, annulation et panne de commit. Couvrir les opérations noyau concurrentes, y compris clôture, masquage et exécution en cours.
- Fixer les effets de désactivation, drainage, annulation SQL, génération suivante et redémarrage, sans supposer que le loader garantit unicité ou confinement. Vérifier la distribution npm installée et des copies divergentes.
- Réconcilier chaque constat en revue croisée indépendante sur un contrat complet ; un test SQL synthétique ou une CI documentaire verte ne remplace ni ces preuves applicatives ni une revue de sécurité du diff futur.

État : aucune nouvelle expérience, aucun test HTTP/PostgreSQL applicatif et aucune extraction dans cette analyse. Les preuves existantes sont `publications-sql-transaction-feasibility.md` et `publications-author-task-consistency.md` ; leur périmètre et leurs limites restent inchangés.
