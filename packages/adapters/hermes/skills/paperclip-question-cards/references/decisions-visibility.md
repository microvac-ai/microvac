# Pourquoi une carte `pending` n'apparaît pas dans Décisions

## Procédure

1. Lister les interactions en attente directement en base (Postgres embarqué Microvac : `psql -h 127.0.0.1 -p 54329 -U paperclip -d paperclip`, mot de passe `paperclip`) :

   ```sql
   select c.issue_prefix||'-'||i.issue_number issue, i.status, t.kind, t.continuation_policy,
          t.dismissed_at is not null dis, t.created_at, left(coalesce(t.title,''),60), t.id
   from issue_thread_interactions t join issues i on i.id=t.issue_id join companies c on c.id=t.company_id
   where t.status='pending' order by t.created_at;
   ```

2. Récupérer le flux réellement servi, par compagnie et par vue : `pc get companies/<companyId>/attention all=true view=<mine|company|unassigned|all>`. Les cartes sont `items[].subject.id` avec `sourceKind == issue_thread_interaction`. Une carte « pool » (aucun responsable) n'est que dans `unassigned`/`all`, une carte `company` que dans `company` : vérifier `all` avant de conclure à une absence.
3. Pour chaque carte manquante, tester les causes ci-dessous dans l'ordre.
4. Si aucune ne colle, exécuter le vrai service contre la base, **depuis un worktree sur `origin/rc`** (le checkout principal est souvent des centaines de commits en retard sur la version déployée ; comparer avec `~/.paperclip/cli/current/node_modules/@microvac/cli/package.json`). Construire d'abord les dépendances (`pnpm install --frozen-lockfile --prefer-offline && pnpm --filter @paperclipai/plugin-sdk... build`), puis un script `server/dbg.ts` (à supprimer ensuite) : `createDb(url)` de `@paperclipai/db` + `attentionService(db).list(companyId, { all: true, allowUnscopedAll: true, includeDismissed: true, userId: "local-board", view: "all" })`, lancé par `npx tsx dbg.ts`. Afficher `dismissal`, `snoozedUntil`, `archivedAt`, `audience`. Comparer avec / sans `includeDismissed`.

## Causes (code : `server/src/services/attention.ts`, `issue-question-context.ts`, `attention-source-eligibility.ts`)

| Cause | Comment la vérifier | Voulu ? |
|---|---|---|
| `ask_user_questions` rendu « historique » par un commentaire humain postérieur (`author_user_id` non nul, sans agent ni run, hors `system_notice`, et — une fois le correctif déployé — `client_request_id` non nul) | compter ces commentaires après `t.created_at`, en séparant `client_request_id` nul (outil `pc`) / non nul (tapé dans l'UI) | Voulu si c'est une vraie réponse d'Antoine : l'agent doit alors retirer sa question (withdraw) et n'en reposer une que s'il manque encore quelque chose. **Bug** quand c'est une note `pc` sur une version sans le correctif |
| Carte reportée (`dismissed_at`) ou mise en attente (`inbox_dismissals`, `decision_triage.snoozed_until`) | tables du même nom | Voulu ; elle revient à la fin du report, souvent perçue comme « nouvelle » |
| Projet en pause manuelle (`projects.pause_reason = 'manual'`) | jointure `issues.project_id` | Voulu (ADR 0030 Microvac) |
| Issue de conversation Dashboard (`issues.origin_kind = 'responsibility_dashboard'`) ou kinds `suggest_routine` / `propose_*` | colonnes | Voulu |
| `request_confirmation` plus ancienne remplacée par une plus récente sur la même issue/destinataire | autres confirmations de l'issue | Voulu |
| Destinataire explicite (`addressee_user_id`) différent du lecteur | colonne | Voulu |

## Carte au « mauvais format » (couleur, fond différents)

La teinte d'une carte vient de `decisionCardTypeForKind` (`packages/shared/src/decision-type-colors.ts`) : un kind absent du mapping est rendu sans couleur de type et paraît « d'un autre style ». Vérifier ce mapping avant de soupçonner le rendu Markdown. Une carte qui revient « nouvelle » après plusieurs jours sort souvent d'une mise en attente (`decision_triage.snoozed_until`).

## Rapport

Rapporter à Antoine sous forme de tableau carte → raison → bug ou voulu, et distinguer ce qu'on a causé soi-même.
