# 12. Core updates from the UI through npm and the upstream managed install

- Status: accepted
- Date: 2026-12-02

## Context

Microvac releases are only a Git tag and a GitHub release (`.releaserc.json`: `main` stable, `rc` prerelease, tags `microvac-v*`). The production instance is built by hand from a tag into `~/.local/opt/microvac/<version>` (2.3 to 4.8 GB per version, a build that saturates the RAM of the 8 GB host it shares with production). Nothing lets an instance admin see or apply a new version.

Upstream Paperclip already ships a managed install (`cli/src/install-store.ts`, `cli/src/commands/update.ts`, `cli/src/commands/service.ts`): one folder per version and a `current` link, a manifest with a channel, a database backup before each update, an atomic switch, automatic rollback when the restarted service fails its health check, and a hot restart where running agent runs are adopted by the new server (or drained with `--wait`). It installs from the npm registry only.

Alternatives considered: a prebuilt archive attached to each GitHub release (new install code to write and maintain), building from source on the host (today's path: too heavy, executes build scripts on the server), a container image (wanted later, once this works).

## Decision

- CI publishes the public packages of `scripts/release-package-manifest.json` (36 today, including the bundled `@microvac/plugin-*` packages the server depends on) under `@microvac` on every release (`scripts/microvac/publish-npm.mjs`, renamed by `scripts/microvac/rename-packages.mjs`): `main` releases on dist-tag `latest` with `--provenance`, `rc` releases on dist-tag `beta` without it, so a Sigstore (Rekor) outage cannot block a prerelease (rc.57 stalled on one, 2026-12-11). Authentication starts with a granular npm token limited to `@microvac` (repository secret `NPM_TOKEN`); trusted publishing replaces it once every package exists on npm.
- Microvac reuses the upstream managed install and update command, reached through hook points (published package name, channel names), never by rewriting them.
- A core update is one unit: server, UI, CLI and built-in plugins move to one Microvac version together. Marketplace plugins keep their own updates (ADR 0011).
- Two update channels, Stable (`latest`) and Beta (`beta`). No alpha channel.
- The instance admin triggers updates from the UI; the server hands the work to the CLI in a separate supervised process so it survives the restart. Auto-update is optional and off by default.
- Restart mode: run adoption by default; drain when the update crosses a minor or major version.
- Under systemd the service unit uses `KillMode=process` (amended 2026-12-03, see below).
- Changing channel never downgrades. Going back is a rollback (previous version) or an advanced version restore, both restoring a labelled pre-update backup.
- The production instance moves to the managed install as soon as the first release is on npm, on the Beta channel. The first stable release follows the first successful Beta update of production from the UI.

## Consequences

- Each new public package added by an upstream merge needs its npm publication rights (the token covers the scope; trusted publishing needs one rule per package).
- The npm token expires (npm limits write tokens to 90 days) and must be rotated until trusted publishing takes over.
- Pre-update backups leave the automatic rotation: about 60 MB each, kept per the retention rule in `core-updates.md`.
- Source checkouts and future container installs cannot be updated from the UI; the UI tells the admin how to update them.
- Database migrations are never reversed: going back always means restoring a backup and losing the data created since.

## Amendment 2026-12-03: run adoption under systemd

The first update of production from the UI (rc.26 to rc.27) lost all 5 running agent runs (`process_not_alive`). The upstream unit sets `KillMode=mixed` (upstream #18598) so that SIGTERM reaches the server alone and the server stops its embedded PostgreSQL in order. But `mixed` then sends SIGKILL to every process still in the unit's control group once the server exits, and detached agent runs live in that group. The hot restart therefore never had a run to adopt. A scratch instance reproduced it: same restart, `KillMode=mixed` lost the run, `KillMode=process` adopted both runs.

Decision: the Microvac unit uses `KillMode=process`. SIGTERM still reaches the server alone; nothing kills what it leaves behind. The server already stops the embedded PostgreSQL on shutdown and reuses one that is still running at start (after a stop timeout). A plain `systemctl stop` leaves running agent runs alive: the next start adopts them or records them as lost, like after a hot restart.

Rejected: moving each run into its own transient unit (`systemd-run --scope`), which changes the adapters' process model and the upstream recovery code; a drain on every update, which makes every update wait for the longest run.

Consequence: the update command restarts the service with the CLI of the version being replaced, and that CLI rewrites the unit from its own template first. Until every instance runs a CLI with the new template, a drop-in (`KillMode=process`) carries the setting; production keeps it versioned with its other drop-ins.

Verified on production (2026-12-03/04), with the drop-in installed: the update from rc.29 to rc.30 adopted 4 running `hermes_local` runs and the update from rc.30 to rc.31 adopted 1; `lostRunIds` was empty both times (`hot-restart-report.json`). An adopted child still writes its stdout to a pipe owned by the old server. The new server reads the run's output back from the spool files of the company-os run-slot wrapper when the child exits (MON-1175). Without that wrapper, the run ends `process_lost` and is retried once.
