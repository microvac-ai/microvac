# Relation to Paperclip

Microvac started as a fork of Paperclip. It no longer merges Paperclip changes ([ADR 0042](docs/microvac/adr/0042-independent-from-paperclip-quality-gates.md)). A useful fix, for example a security fix, is ported by hand in a normal PR.

Internal names stay as they are: `@paperclipai/*` imports, `PAPERCLIP_*` variables, the `~/.paperclip` data directory and the database names. UI text is rebranded at build time by `ui/src/microvac/brand/vite-brand-plugin.ts`. Never renumber or edit a released database migration.

## Publishing under `@microvac`

Published packages are renamed at publish time, never in the source. On a directory prepared for publishing (workspace ranges resolved, as `scripts/prepare-bundled-package.mjs` does), run `node scripts/microvac/rename-packages.mjs <publish-dir>` before `npm pack`/`npm publish`: `@paperclipai/<x>` becomes `@microvac/<x>`, the CLI `paperclipai` becomes `@microvac/cli` with a `microvac` bin (`paperclipai` kept as an alias), and every `@paperclipai/<x>` dependency becomes an npm alias to `@microvac/<x>`, so compiled imports keep resolving. `--dry-run` lists every public package with its published name.
