# Keeping up with Paperclip

Microvac tracks Paperclip as the `upstream` remote and merges its fixes regularly.

```bash
git remote add upstream https://github.com/paperclipai/paperclip.git   # once
scripts/microvac/sync-upstream.sh                                         # each sync
```

The script fetches `upstream/master`, creates `chore/upstream-sync-<date>` from `origin/rc`, merges, and resolves the conflicts on fork-owned files automatically. Any other conflict stops the script: resolve it by hand, run the checks, then open the PR to `rc`.

## Fork-owned files

These files are Microvac's own. On a merge, Microvac's version always wins (and upstream workflows stay deleted):

| Path | Why |
|---|---|
| `README.md`, `CREDITS.md`, `UPSTREAM.md`, `CONSTRAINTS.md` | Microvac documentation |
| `.github/workflows/**` | Upstream workflows target Paperclip's runners and release infrastructure; only `quality-release.yml` runs here |
| `.github/CODEOWNERS` | Upstream maintainers are not reviewers here |
| `.releaserc.json`, `deploy/images.txt`, `scripts/release-images.sh` | Microvac release pipeline (tags `microvac-v*`) |
| `scripts/microvac/**`, `**/microvac/**` | Microvac modules |
| `ui/public/site.webmanifest`, `ui/public/favicon*`, `ui/public/apple-touch-icon.png`, `ui/public/android-chrome-*.png` | PWA name and icons are Microvac |

`ui/index.html` also says Microvac, but it is not fork-owned: upstream changes its startup guard often, so a conflict there is resolved by hand (keep upstream's change, keep the Microvac name).

## Rules that keep merges cheap

- Keep internal names identical to upstream: `@paperclipai/*` imports, `PAPERCLIP_*` variables, `~/.paperclip` data directory, database names. The npm scope becomes `@microvac` only when packages are published.
- Put Microvac behaviour in its own modules (`server/src/microvac/`, `ui/src/microvac/`) and call them from upstream files through a single, small hook.
- UI text is rebranded at build time by `ui/src/microvac/brand/vite-brand-plugin.ts`; never replace "Paperclip" in upstream `ui/src` modules (only `ui/index.html` and the manifest are edited by hand). The same plugin relabels upstream's connector catalog "Plugins" → "Connectors" in the modules listed in `ui/src/microvac/brand/connector-labels.ts`; its test fails when upstream adds a "Plugins" label elsewhere, so a sync adds the new module to the list.
- Never renumber or edit upstream database migrations. Microvac avoids migrations whenever a derived value is enough.

## Publishing under `@microvac`

Published packages are renamed at publish time, never in the source. On a directory prepared for publishing (workspace ranges resolved, as `scripts/prepare-bundled-package.mjs` does), run `node scripts/microvac/rename-packages.mjs <publish-dir>` before `npm pack`/`npm publish`: `@paperclipai/<x>` becomes `@microvac/<x>`, the CLI `paperclipai` becomes `@microvac/cli` with a `microvac` bin (`paperclipai` kept as an alias), and every `@paperclipai/<x>` dependency becomes an npm alias to `@microvac/<x>`, so compiled imports keep resolving. `--dry-run` lists every public package with its published name.
