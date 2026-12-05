# MON-1238 — Plan : retour à l'esthétique classique des cartes de décision

Statut : plan validé par grilling (4 questions, 4 réponses reçues). Ne pas implémenter dans ce run — carte de plan pour Antoine, puis sous-issue dev.

## Décisions actées (Antoine, 2026-12-05)

| # | Question | Réponse |
|---|---|---|
| 1 | Périmètre | `/decisions` dans microvac (notre fork Paperclip auto-hébergé), confirmé |
| 2 | Autorité d'implémentation | Interdiction constitutionnelle de contribution de code à Paperclip **levée pour ce chantier, sur microvac uniquement** — un agent dev l'implémente |
| 3 | Direction visuelle | Retour à l'esthétique classique **pré-29 juillet 2026** : 5 couleurs/icônes par type de source + rail gauche 4px |
| 4 | Surfaces | Les deux : la carte dans la file d'attente ET le contenu déplié (carte de décision en détail) |

## Ce qu'on répare et pourquoi

Le 29/31 juillet 2026 (commit `492555aaf9`, doc/design/DECISION-SHEET.md "Decision cards flattened to two types"), la file est passée de 5 vocabulaires couleur/icône (un par type de source) à 2 types empruntés au statut de tâche (`blocked` rouge / `in_review` violet), le rail gauche de 4px a disparu, et le badge de sévérité (Critical/High) est devenu un filtre de barre d'outils au lieu d'un badge visible sur la carte. Antoine juge cette version "pas très jolie" et veut retrouver le langage visuel d'avant, plus riche et plus lisible au premier coup d'œil.

**Important — ceci n'est PAS un `git revert 492555aaf9`.** 69+ commits ont modifié `AttentionQueueRow.tsx` et `lib/attention.ts` depuis cette date, dont de vraies fonctionnalités et corrections sans rapport avec la couleur :
- fix : une ligne "blocked" se déclarait bloquée par elle-même (serveur)
- fix : la clé de tâche manquait sur les lignes où le sujet EST la tâche (`attentionTaskRef`)
- fix : le quicklook de tâche restait coincé ouvert (boucle de focus Radix)
- l'anneau de sélection au clavier (j/k) vs. au clic — accessibilité
- la bande de triage par carte, la ligne d'audience ("Pour @x"), les preuves d'obligation
- les actions de décision compactes en ligne (Approve/Reject direct sans déplier)
- les tokens de mouvement (disclosure, crossfade) sur l'ouverture/fermeture

Un revert littéral perdrait tout ça pour gagner la couleur. **Le dev greffe le système couleur/icône/rail/sévérité d'avant sur la structure actuelle du composant**, il ne restaure pas l'ancien fichier.

## Cible technique

### A. `ui/src/lib/attention.ts`
Référence exacte à relire : `git show 492555aaf9^:ui/src/lib/attention.ts`.

Restaurer :
- `type AttentionTone = "sky" | "violet" | "rose" | "amber" | "neutral"`
- `TONE_STYLE` : accent (`bg-{color}-500` pour le rail), icon (`text-{color}-600 dark:text-{color}-400`), chip (border/bg/text, valeurs réutilisables telles quelles — déjà conformes aux tokens)
- `attentionTone(item)` : rose → `failed_run`/`agent_error_alert` ; amber → `blocker_attention`/`recovery_action`/`budget_alert` ; neutral → `join_request` ; violet → `item.detail?.kind === "plan_approval"` ; sky → tout le reste (`approval`, `issue_thread_interaction`, `review`, `productivity_review`, défaut)
- **Point ouvert pour le dev** : le `sourceKind` `"decision"` n'existait pas encore en juillet (il arrive avec le mode "propose" / Décisions v1, commit `9c1f8e7887`). Recommandation : le ranger en `sky` (même famille que `approval`/`issue_thread_interaction` — une décision à trancher, pas une alerte). Pas bloquant, mais à signaler dans la PR.
- `sourceMeta` avec icône par source (`ShieldCheck`, `MessageSquareQuote`, `UserPlus`, `LifeBuoy`, `Zap`, `Ban`, `Eye`, `RefreshCw`, `DollarSign`, `AlertTriangle`) + une icône pour `"decision"` (nouveau, recommandation : `Eye` ou une icône dédiée — choix du dev, non bloquant)
- `severityBadge(severity)` : badge Critical (rouge) / High (orange) inline sur la carte, `null` pour Medium/Low (comme avant)

Garder inchangé : `attentionTaskRef`, `isInlineResolvable`, `attentionDetailLine`, `attentionDetailImages`, `attentionImageUrl`, `decideByLabel` — aucun rapport avec la couleur.

### B. `ui/src/components/AttentionQueueRow.tsx` (surface file d'attente)
Référence exacte : `git show 492555aaf9^:ui/src/components/AttentionQueueRow.tsx`.

- Remplacer `ATTENTION_ROW_TONE` (2 entrées, bordure + badge pleins) par `tone = attentionToneStyle(item)` (5 entrées)
- Carte : retirer la bordure teintée pleine carte (`tone.shell`), revenir à `border border-border` neutre
- Ajouter le rail gauche 4px : `<span className={cn("absolute inset-y-0 left-0 w-1", tone.accent)} aria-hidden />` (nécessite `relative` sur le conteneur — déjà présent)
- Bandeau meta : remplacer `<StatusGlyph status={status} size="sm" />` + badge plein par l'icône de source teintée (`<Icon className={cn("h-3.5 w-3.5", tone.icon)} />`) à côté du label, dans le style texte simple d'avant (pas de badge-pilule plein)
- Réinsérer le badge de sévérité (`severityBadge`) juste après le label de source, visible sur la carte (pas seulement filtrable en barre d'outils)
- Garder tout le reste tel quel : breadcrumb clé de tâche, "decide by", audience/claim, preuves d'obligation, triage, disclosure/crossfade, actions compactes, sélection clavier

### C. `ui/src/components/DecisionCard.tsx` (surface détail — contenu déplié)
Constat après lecture : ce fichier **n'a pas été touché** par le commit du 29/31 juillet. Il a son propre système de tons par état de décision (`pending`/`destructive`/`success`/`partial`/`failed`/`neutral`, bordures et badges sky/rose/emerald/amber — déjà dans l'esprit "classique" demandé) et n'a jamais adopté la taxonomie à 2 types. Rien à régresser ici.

Seul ajustement recommandé pour la cohérence visuelle : une fois A+B livrés, repasser en revue (contact-sheet) le poids visuel du rail 4px + icône teintée de la carte collapsed à côté du contenu déjà coloré de la carte dépliée, pour vérifier qu'ils ne se contredisent pas (ex. rail rose à gauche + bordure sky à l'intérieur sur une même carte "pending"). Pas un changement de code a priori, un garde-fou de revue.

### D. Tests
`DecisionCard.test.tsx` ne devrait pas bouger (composant non touché). `AttentionQueueRow` n'a pas de fichier de test dédié visible — vérifier la suite storybook-visual existante pour les 5 types de source et re-baseliner les snapshots affectés (changement visuel assumé et attendu).

## Déviation volontaire signalée (à faire trancher par Antoine si besoin)

Les tokens de mouvement (disclosure 160ms/110ms, crossfade) et le rail-level selection ring clavier-only sont postérieurs au 29 juillet et n'existaient pas dans la version "classique". Ils sont **conservés** par ce plan car ce sont des corrections d'affordance et d'accessibilité indépendantes de la couleur, pas des choix esthétiques contestés. Si Antoine veut littéralement zéro animation sur l'ouverture (comportement pré-29-juillet : snap instantané), le signaler — sinon ce plan les garde par défaut.

## Suite

1. Consigner cette décision dans `doc/design/DECISION-SHEET.md` (fait, entrée ajoutée).
2. Carte de plan envoyée à Antoine sur MON-1238 (ce document).
3. Sous-issue de production créée, assignée à un agent dev (autorité de contribution de code levée pour microvac sur ce chantier précis), avec ce plan en contexte.
