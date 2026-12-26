# Contrat qualité — Microvac

Barre de qualité de ce dépôt. Elle se lit avant d'écrire du code et ne s'abaisse jamais pour faire passer un changement : corriger le code, ou déclarer une exception datée ci-dessous.

Skill de référence : `constraint-driven-development` (Company OS). Relevé initial : à compléter au premier chantier (sous-mode `ratchet`).

## Plancher

- Aucun nouveau commentaire de suppression (`# nosec`, `# noqa`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `#pragma warning disable`, `[SuppressMessage]`, `nosemgrep`…) sans exception déclarée.
- Aucun test supprimé, ni marqué skip, only ou xfail.
- Aucun stub laissé dans le code de prod (`NotImplementedError`, `NotImplementedException`, `TODO`).
- Aucun secret dans le dépôt ni dans son historique.
- Ce fichier ne s'abaisse pas pour faire passer un changement.

## Seuils appliqués

Écrire le sens dans le seuil (`>= 80 %`, `<= 200 kB`, `0 constat`).

| Dimension | Seuil | Commande | Raison | Exécuté à |
|---|---|---|---|---|
| Sécurité du code | 0 constat ERROR | `semgrep scan --config p/default --error` | le reste est trié en revue | CI |
| Architecture et règles de code | 0 constat bloquant | `pnpm check` | voir `tools/quality/README.md` | pre-push, CI |
| Secrets | 0 constat | `gitleaks dir . --redact --no-banner` | une fuite ne se rattrape pas | CI |
| Dépendances | 0 vulnérabilité high ou plus | `osv-scanner scan source -r .` | en dessous, surtout du bruit | CI |

## Mesures sans seuil

Valeurs du jour qu'on refuse de dégrader. Une amélioration se relève dans la même PR.

| Mesure | Valeur du jour | Sens | Commande |
|---|---|---|---|
| Tests | à relever | ne doit pas baisser | commande de test du projet |
| Couverture des lignes | à relever | ne doit pas baisser | couverture du runner existant |

## Exceptions

Une exception exempte un chemin d'une règle jusqu'à son échéance (AAAA-MM-JJ) ; elle porte un responsable. Durée par défaut : 90 jours.

| ID | Règle | Chemin | Raison | Responsable | Échéance |
|---|---|---|---|---|---|
| EX-001 | Aucun test supprimé, ni marqué skip | `scripts/microvac/ci-test-exclusions.txt` | le fork supprime les workflows amont (`docker.yml`, `release.yml`, `runner-image.yml`) que ces tests lisent ; la CI Microvac ne construit pas le démon Rust `paperclip-runnerd` qu'exigent les 2 tests d'intégration native-runtime | Antoine | 2027-03-01 |
