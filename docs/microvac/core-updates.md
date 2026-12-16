# Core updates

How an installed Microvac instance learns about, applies and reverts a new version. Decision: ADR 0012. Terms: `GLOSSARY.md` (Core update, Update channel, Managed install, Run adoption, Drain, Pre-update backup, Rollback, Version restore).

## Publishing

- Every release of the `quality-release` workflow publishes the public packages under `@microvac` (rename at publish time, `--provenance`): `scripts/microvac/publish-npm.mjs`, called by semantic-release. It skips a version already on the registry, so a failed release can be re-run.
- After semantic-release, `scripts/microvac/release-outcome.mjs` fails the job when releasable commits stay unreleased on an unchanged branch (semantic-release exits 0 without publishing when the branch moved during its run). If the branch moved, the newer push's run releases them.
- `main` → dist-tag `latest` (Stable channel). `rc` → dist-tag `beta` (Beta channel).
- Authentication: repository secret `NPM_TOKEN` (granular, write on `@microvac` only). Later: trusted publishing, then the secret is deleted.

## Channels

- Stable and Beta. Chosen by the instance admin in Settings > Instance; stored in the managed install manifest so the CLI and the UI agree.
- First install: Stable by default; Beta while no stable release exists.
- Beta also follows Stable: Beta offers the newer of the `beta` and `latest` dist-tags, so a beta instance on the last rc gets the stable release cut from it.
- Changing channel changes which versions are offered next. It never downgrades: an instance on `0.2.0-rc.4` switched to Stable is offered nothing until a stable `>= 0.2.0` exists.

## Detection and notice

- The server checks the dist-tag of its channel every 6 hours, plus a "Check now" button.
- Instance admins only: a badge on Settings > Instance and a discreet banner at the top of the UI, with the release notes of the target version (GitHub release).
- Push notification for a new version: optional, off by default.
- A version change made outside the UI (CLI `microvac update`, script) is seen at server start: it becomes the last run (trigger `external`, succeeded, previous version → running version), so a stale failure stops showing.

## Applying an update

1. Admin clicks "Update" (or auto-update fires inside the update window).
2. The server starts the CLI update in a separate supervised process (it must survive the server restart) and streams its progress to the UI.
3. Check that every `@microvac/*` package the target CLI pins at its version is on npm (`cli/src/payload-published.ts`); otherwise stop before any change.
4. Pre-update backup, labelled with the current version, kept outside the automatic rotation.
5. Install the target version next to the current one, switch the `current` link atomically.
6. Restart:
   - same minor version (e.g. `0.2.0-rc.3` → `0.2.0-rc.4`, `0.2.1` → `0.2.2`): run adoption, no wait;
   - minor or major crossed: drain, 10 minutes max. On timeout, a manual update shows "N runs still active" with Force (adoption) or Cancel; an auto-update is postponed to the next window.
7. Health check on the expected version. Failure → automatic rollback to the previous version and restart; the UI reports it.

## Auto-update

- Off by default. When on: applies the newest version of the instance's channel inside the update window (default 03:00, instance time, adjustable). Never downgrades, never changes channel.

## Going back

- **Rollback** (one click, admin): previous version + its pre-update backup. The dialog states that data created since the backup is lost.
- **Version restore** (advanced, troubleshooting only): lists the versions that still have a pre-update backup, with the backup date and the data-loss warning; requires an explicit acknowledgement.
- Retention of pre-update backups: the last 5, plus the last one taken on each stable version.

## Install modes

- Only a managed install can be updated from the UI. A source checkout or a container shows the manual procedure instead.
- Production moves to the managed install with the first npm release (existing unit `microvac.service`, alias `paperclipai.service`, whose base ExecStart already calls the upstream managed-install shim; the memory cap, OAuth proxy and skill-link drop-ins stay; `zz-microvac.conf` ExecStart goes).

## Server

- Code: `server/src/microvac/updates/`. Admin API under `/api/microvac/updates` (status, `check`, `apply`, `force`, `cancel`, `rollback`, `restore`, `PATCH settings`); `rollback` and `restore` require `acknowledgeDataLoss: true`. Each mutation is written to the activity log of every company.
- State: `microvac-updates.json` next to `microvac.yml` (settings, last check, current run). Update processes write `microvac-updates/<run>.log` and `<run>.exit` there.
- A new version is offered only once `@microvac/server@<version>` resolves on the registry: the dist-tag moves minutes before the server tarball is downloadable. Until then the server re-checks every 20 minutes.
- Under systemd the unit uses `KillMode=process`: a restart signals the server alone and leaves agent runs alive for the next server to adopt (ADR 0012 amendment).
- The CLI runs in a transient user unit (`systemd-run --user`, `OOMScoreAdjust=500`) when the server runs under systemd, otherwise as a detached process. The next server reads the exit code and the log tail to report the result.
- The server drains runs itself when a minor or major version is crossed, then runs `microvac update --version <target> --beta|--latest --yes --adopt`. The channel is set with `microvac update --set-channel stable|beta`.
- `MICROVAC_NPM_REGISTRY` and `MICROVAC_RELEASES_REPO` point an instance at another registry or release repository.

## Board

- Settings > Instance > General, section Updates (`ui/src/microvac/updates/`): version and channel, Check now, release notes, Update with live progress (log tail, refreshed every 3 s while a run is live), Force/Cancel after the drain times out, rollback and version restore behind a data-loss acknowledgement, auto-update window and the push notice.
- A dismissible banner tells instance admins about a new version or an update that did not complete. Other users never call the updates API.

## Who

- Only the instance admin sees the notice and can update, change channel, enable auto-update, roll back or restore.

## Delivery order

Each slice is one PR to `rc`; the next slice starts once the previous one is merged.

1. **Publishing.** Release job publishes the `@microvac` packages (`rc` → `beta`, `main` → `latest`, `--provenance`, `NPM_TOKEN`). Done when the release that follows the merge is on npm under `beta` and a scratch install of `@microvac/cli` from npm starts a throwaway instance.
2. **Managed install under the Microvac name.** Hook points so the upstream install, update, shim and service use `@microvac/cli` and the `microvac` bin; channels Stable/Beta mapped to `latest`/`beta`; labelled pre-update backups with their retention; drain when a minor or major version is crossed, adoption otherwise. Done when `microvac update` moves a scratch managed install from one published rc to the next and `microvac update --rollback` brings it back with its backup.
3. **Production on the managed install.** Production moves to the managed install on Beta (procedure and fallback in the slice report). Done when `microvac.service` runs the published package with its drop-ins and agent runs keep working.
4. **Server.** Update check per channel, update state, admin-only API (status, check, apply with progress, force/cancel drain, rollback, version restore, channel, auto-update and window), update run in a supervised process that survives the restart, auto-update scheduler.
5. **UI.** Settings > Instance updates section, admin badge and banner with release notes, rollback and advanced version restore dialogs, push option (off).
6. **First stable.** Once production has been updated from the UI to a newer Beta, `rc` is merged into `main`.

## Later (separate topics)

- Container image of the core.
- LLM-assisted export of the data created since a backup, to re-import it after a version restore.
- Trusted publishing replacing `NPM_TOKEN`.

## Unproven assumptions

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| The published packages run Microvac with plain `node dist/index.js`. Production starts the server with `--import tsx` today, reason unknown. | The managed install starts the published CLI, not a source tree. | Production migration |
| The upstream managed install works with the `@microvac/cli` name and `microvac` bin once the hard-coded `paperclipai` names go through hook points. | Install, update, shim and service all name the package. | Every step |
| Hot restart adopts runs started by the Hermes adapter and other Microvac plugins. | Default restart mode. | Run adoption. Disproved under `KillMode=mixed` (2026-12-03), fixed with `KillMode=process` (ADR 0012 amendment); proven on a scratch instance for `claude_local`, then on production for the Hermes adapter (`hermes_local`): rc.29 to rc.30 adopted 4 running runs and rc.30 to rc.31 adopted 1, none lost (2026-12-03/04). An adopted run's stdout pipe belonged to the old server: its output is read back from the run-slot wrapper's spool files when it exits (MON-1175); without that wrapper the run ends `process_lost` and is retried once. |
| npm caps granular write tokens at 90 days. | Token rotation cadence. | Nothing (reminder only) |
| The upstream systemd unit written by `service install` keeps the existing drop-ins working. | Production memory cap, OAuth proxy, skill links. | Production migration |
