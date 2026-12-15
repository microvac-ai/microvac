# ADR 0039 — Règles de travail des agents Hermes dans le message de réveil

- Statut : accepté (2026-12-15)
- Contexte amont : company-os ADR 0029 §6 (« Socle commun allégé »), lot 3d ; MON-1486

## Contexte

Chaque agent `hermes_local` recevait à chaque appel deux jeux de règles
d'exécution : le socle commun que company-os préfixe à ses instructions
(`agents/_shared/core.md`, ≈ 3 000 tokens) et le contrat d'exécution de
l'adaptateur (`src/server/microvac/execution-contract.ts`, commit 70c061d5fb).
Le contrat d'exécution (états finaux valides, attentes externes, réveils de
reprise et de monitor) existait donc deux fois, et les autres règles de travail
(délégation, revue, blocage, livrable, code livré, Definition of Done, cartes,
handoff de contexte, leçons) n'existaient que dans company-os.

## Décision

1. Les règles de travail communes à tout run vivent dans l'adaptateur, une
   seule fois : `HERMES_WORK_RULES`, dans la surcouche système éphémère de
   Hermes (réappliquée à chaque appel, jamais dupliquée par une reprise), juste
   après le contrat d'exécution.
2. Elles ne nomment ni personne ni company : les instructions de la company
   disent qui prend quelle escalade (agent ops, chef de cabinet, reviewer) et
   quelles validations humaines s'appliquent.
3. Les skills de flotte (ADR 0038) ne sont nommées que si l'adaptateur les lie
   (`fleetSkills` différent de `false`).
4. Les instructions de company gardent l'identité, l'autorité, les validations
   constitutionnelles et le style.

## Conséquences

- company-os retire ces règles de son socle (lot 3d du recentrage) ; la mesure
  avant/après est dans MON-1486.
- Modifier une règle de travail = PR Microvac ; modifier une autorité ou un gate
  = PR company-os.
