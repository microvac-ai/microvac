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

## Rules that keep merges cheap

- Keep internal names identical to upstream: `@paperclipai/*` imports, `PAPERCLIP_*` variables, `~/.paperclip` data directory, database names. The npm scope becomes `@microvac` only when packages are published.
- Put Microvac behaviour in its own modules (`server/src/microvac/`, `ui/src/microvac/`) and call them from upstream files through a single, small hook.
- Never renumber or edit upstream database migrations. Microvac avoids migrations whenever a derived value is enough.
