# ADR 0036 — Garde de run de l'adaptateur Hermes

- Statut : accepté (2026-12-14)
- Contexte amont : company-os ADR 0029 §2 (« Recentrer company-os sur le socle de flotte »)

## Contexte

Les agents `hermes_local` sont lancés par `adapterConfig.hermesCommand` =
`company-os/tools/paperclip-run-slot.py`. Ce wrapper vit hors de Microvac parce
que l'adaptateur Hermes n'était pas modifiable (ADR 0012 de company-os). Il fait
quatre choses que Microvac ne fait pas :

1. un verrou par profil Hermes (`HERMES_HOME`) pendant tout le run : deux
   identités qui partagent un profil ne réconcilient pas les liens de skills en
   même temps (« occupied by another installation ») ;
2. l'attente pendant `hermes update` (un lancement pendant la mise à jour échoue
   en 150 ms et brûle les relances) ;
3. la relance d'une demande jamais envoyée (gateway qui draine ou démarre),
   jamais d'un run au résultat inconnu ;
4. la sortie vers un spool quand un redémarrage à chaud de Microvac adopte le
   run sans ses tuyaux, et le code de sortie lu par
   `adopted-run-output-recovery.ts`.

Il porte aussi le contrôle des tours par workspace (`hermes-turn-control.py`), le
contexte de run lu par le plugin `paperclip-guard` et le relais de cession des
runs secondaires.

Le plafond global de runs (N créneaux `flock`) est en revanche déjà porté par
Microvac : `MICROVAC_MAX_CONCURRENT_RUNS` (`instance-run-slots.ts`), et le refus
de démarrer deux runs sur un profil partagé (`SharedProfileBusy`).

## Décision

Le wrapper devient le garde de run de l'adaptateur Hermes :
`packages/adapters/hermes/runtime/hermes-run-guard.py` (+ `hermes-turn-control.py`),
publié avec le paquet. Quand ni `hermesCommand` ni `command` n'est fixé,
l'adaptateur lance `python3 runtime/hermes-run-guard.py chat …` avec
`PAPERCLIP_REAL_HERMES` = la CLI Hermes. `runGuard: false` le désactive ; Windows
ou garde absent → lancement direct de `hermes`.

Le garde ne tient plus de créneau global : le plafond reste à Microvac. Il garde
les mêmes répertoires et noms de verrous (`PAPERCLIP_RUN_SLOT_LOCK_DIR`, défaut
`~/.paperclip/run-slots`), donc l'ancien wrapper et le garde s'excluent sur un
même profil pendant la bascule.

Un processus séparé reste nécessaire : seul un processus hors du serveur survit
à un redémarrage avec `KillMode=process` et peut écrire le spool.

## Conséquences

- Basculer un agent = retirer `hermesCommand` de son `adapterConfig`. Retour
  arrière = le remettre.
- company-os retire `paperclip-run-slot.py`, `paperclip-apply-run-slot.py` et
  `hermes-turn-control.py` une fois la bascule vérifiée en production.
- Les tests Python du garde tournent dans la CI (`quality`).
