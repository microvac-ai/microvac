# Qualification du confinement d'exécution Archify dans Microvac (MON-1475)

Statut : analyse de plateforme, sans déploiement, sans accès à un dépôt
utilisateur ni à un secret. Aucune ligne du plugin Archify n'a été exécutée ;
seuls des fixtures synthétiques (fichiers factices, boucles CPU) ont tourné
dans une sandbox isolée pour qualifier les primitives disponibles.

## Portée et limite assumée

Microvac n'a aujourd'hui aucune instance de production qui lui soit propre :
`docs/microvac` / `knowledge/projects/microvac.md` indique un staging "à
brancher après la première image publiée" — il n'existe pas encore. Le
"runtime réellement déployé" se réduit donc au contrat d'image que le dépôt
publie et que les utilisateurs font tourner eux-mêmes :
`Dockerfile` (`node:24-trixie-slim`, utilisateur non-root `node`, `tini` en
PID 1), `docker/docker-compose.yml` (pas de `cap_drop`, pas de
`security_opt`, seul `pids_limit: 2048` déclaré côté serveur), et les unités
podman quadlet (`docker/quadlet/*`) pour l'auto-hébergement. Aucun de ces
artefacts ne confine davantage le conteneur serveur lui-même ; Archify, s'il
tourne comme sous-processus du serveur, hérite donc du même socle noyau que
l'hôte Linux sous-jacent, pas d'un bac à sable additionnel fourni par
Microvac.

Je n'ai ni accès docker/podman fonctionnel ici (socket docker refusé : voir
fixture `docker-socket-inaccessible`, pas de `podman`), ni mandat pour
construire/démarrer l'image réelle. Les fixtures ci-dessous tournent donc sur
l'hôte Linux qui exécute ce run (noyau partagé avec le conteneur cible,
cgroups v2, AppArmor Ubuntu) comme le meilleur proxy accessible sans déployer
ni ouvrir d'accès. C'est une limite réelle, pas un résultat de production :
une vérification en conditions one-shot sur l'image construite devra confirmer
que le profil seccomp par défaut de l'exécuteur de conteneurs choisi (Docker
ou podman en prod utilisateur) autorise bien `unshare(CLONE_NEWUSER)` depuis
l'intérieur du conteneur — c'est la seule inconnue non levée par ce rapport.

## Méthode

Script reproductible : `packages/microvac-archify/qualify/confinement-fixtures.sh`.
Exécution : `bash packages/microvac-archify/qualify/confinement-fixtures.sh`.
Aucun réseau, aucun secret, aucun dépôt tiers requis — uniquement des
fixtures locales dans un répertoire temporaire, nettoyé par un `trap`.

## Résultats (exécution réelle, 2026-12-10)

| Critère demandé | Preuve | Résultat |
| --- | --- | --- |
| Absence d'accès réseau | `bwrap --unshare-all` + `curl` vers 1.1.1.1 | PASS — `Could not connect to server` (exit 7), aucune route hors netns isolé |
| Système de fichiers isolé, entrée en lecture seule | `--ro-bind` d'un répertoire fixture, tentative d'écriture | PASS — `Read-only file system` (exit 2), fichier source inchangé après coup |
| Limite mémoire | `ulimit -v 50 MB` puis allocation de 200 MB en Python | PASS — `MemoryError` immédiat, pas d'OOM du host |
| Limite CPU/temps | `ulimit -t 1` puis boucle infinie | PASS — tué en ~1s (SIGKILL, exit 137) |
| Limite de processus (fork bomb) | `ulimit -u 5` puis fork bomb `: () { : \| : & }; :` | PASS — `Resource temporarily unavailable`, pas de saturation du host |
| Nettoyage, pas de processus orphelin | `timeout` sur un `sleep 30` confiné, `pgrep` après coup | PASS — 0 processus restant après l'expiration |
| Comportement fail-closed | Vérification de présence de `bwrap` avant tout lancement | PASS ici (bwrap installé) — **si `bwrap` est absent, l'intégration doit refuser de lancer Archify, jamais retomber sur un `exec` non confiné** (point de conception, pas un fixture testable en soi) |
| Compatibilité installation | `bwrap --unshare-all` sans aucune capability additionnelle, utilisateur non-root, cgroups v2 nsdelegate actif | PASS — fonctionne sans `--privileged`, sans `CAP_SYS_ADMIN` explicite, sans accès docker |

Sortie complète du script : exit code 0, "RESULT: all confinement fixtures PASS".

## Capacité manquante identifiée

`unshare --user` nu (sans bwrap) est refusé par ce host malgré
`kernel.unprivileged_userns_clone=1` :
`unshare: write failed /proc/self/uid_map: Operation not permitted`. C'est
une restriction AppArmor Ubuntu qui bloque les namespaces utilisateur non
privilégiés pour les binaires génériques, mais laisse passer `bwrap` (profil
AppArmor dédié, hérité de l'usage Flatpak/Chromium sur Ubuntu). Conséquence
directe : **l'intégration Archify doit invoquer `bwrap`, jamais `unshare(2)`
directement ou via une bibliothèque Node qui romprait le namespace sans passer
par le binaire `bwrap`** — sinon elle échoue de façon imprévisible selon la
politique AppArmor de l'hôte de déploiement. Cette dépendance à `bwrap` doit
être vérifiée comme précondition d'installation (fixture
`bwrap-present` ci-dessus) et fail-closed si absente.

L'accès au socket Docker est refusé pour l'utilisateur du conteneur serveur
(`permission denied`) : aucun chemin d'évasion ni d'isolation supplémentaire
via l'API Docker n'est disponible ni nécessaire depuis l'intérieur du
conteneur serveur ; ce n'est pas un défaut, c'est confirmé comme n'étant pas
une dépendance de l'intégration.

## Recommandation d'intégration (sans privilège additionnel)

1. Invoquer `bwrap` en sous-processus Node (`child_process.execFile`), jamais
   une bibliothèque qui appelle `unshare(2)` directement.
2. Toujours passer `--unshare-all` (réseau + user + pid + ipc + uts +
   cgroup), `--die-with-parent`, et lier l'entrée du dépôt via `--ro-bind`
   uniquement — jamais `--bind` en écriture sur le dépôt analysé.
3. Poser les limites de ressources via `ulimit`/`prlimit` dans le shell lancé
   par `bwrap` (mémoire virtuelle, temps CPU, nombre de processus), plus un
   `timeout` externe en garde-fou pour le temps mur et la terminaison du
   groupe de processus.
4. Vérifier la présence de `bwrap` à l'installation du plugin
   (`server/src/microvac/install/probe.ts` est l'endroit analogue existant
   pour ce type de vérification) et refuser (fail-closed) toute exécution
   d'Archify si le binaire est absent ou si un fixture de cette suite échoue
   au démarrage — jamais de repli silencieux vers une exécution non confinée.
5. Documenter `bwrap` comme dépendance d'installation dans le Dockerfile de
   production et dans le guide d'auto-hébergement, aux côtés de `git`/`gh`
   déjà présents.
6. Avant la mise en production de l'intégration, faire confirmer par un test
   one-shot sur l'image réellement construite (Docker ou podman) que le
   profil seccomp par défaut de l'exécuteur cible n'interdit pas
   `unshare(CLONE_NEWUSER)` à l'intérieur du conteneur — seul point non
   couvert par ce rapport faute d'accès déploiement.

Aucune capacité Linux additionnelle (`CAP_SYS_ADMIN`, `--privileged`,
accès Docker) n'est nécessaire pour les garanties demandées.
