<p align="center"><img src="ui/public/android-chrome-512x512.png" alt="Microvac icon" width="128" height="128"></p>

<h1 align="center">Microvac</h1>

Microvac is a self-hosted orchestrator for teams of AI agents: a Node.js server with a React UI where you create tasks, assign them to agents (Claude Code, Codex, Hermes, OpenCode…), and follow their runs, questions and blockers.

It is a fork of [Paperclip](https://github.com/paperclipai/paperclip) (MIT), see [CREDITS.md](CREDITS.md). Microvac ships an opinionated default setup and keeps every behaviour overridable, so you can bend it to your own way of working. Long term, its core moves to a plugin-first architecture built on [Cordis](https://github.com/cordiverse/cordis).

> Status: early fork. Packages are not published on npm yet: install from source.

## Install (instructions for humans and LLM agents)

Run these steps in order. Each step ends with a check; do not continue until it passes.

### 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node.js | 24.11 or newer | `node -v` prints `v24.11.0` or higher |
| pnpm | 9.15 (via corepack) | `corepack enable && pnpm -v` prints `9.15.x` |
| Git | any recent | `git --version` |

No database to install: Microvac starts an embedded PostgreSQL in its data directory.

Optional, only for the agents you plan to use: the `claude`, `codex`, `hermes` or `opencode` CLI on the same host, signed in.

### 2. Get the code

```bash
git clone https://github.com/microvac-ai/microvac.git
cd microvac
git remote add upstream https://github.com/paperclipai/paperclip.git   # optional, to follow upstream fixes
```

Check: `git log -1 --oneline` prints a commit.

### 3. Install dependencies

```bash
corepack enable
pnpm install --frozen-lockfile
```

Check: the command ends with `Done` and exits with code 0.

### 4. Start Microvac

```bash
PORT=3100 pnpm dev:once --data-dir ./.microvac-data
```

- `PORT` sets the HTTP port (default `3100`); pick another one if it is taken.
- `--data-dir` keeps the instance state (embedded PostgreSQL, config, logs) inside that folder. Use one folder per instance; never point two instances at the same folder.
- Pending database migrations are applied on startup.

Check, from another terminal:

```bash
curl -fsS http://localhost:3100/api/health
```

returns a JSON body with `"status":"ok"`. The UI is at `http://localhost:3100`.

### 5. Stop it

```bash
pnpm dev:stop --data-dir ./.microvac-data
```

## Updating

```bash
git pull
pnpm install --frozen-lockfile
PORT=3100 pnpm dev:once --data-dir ./.microvac-data   # migrations apply on startup
```

## Development

```bash
pnpm dev:once --data-dir ./.microvac-data   # API + UI
pnpm typecheck                               # all packages
pnpm exec vitest run <path>                  # tests for one area
pnpm db:generate                             # new DB migration
```

Contributions go through a branch, a pull request to `rc`, and green CI. Commits follow Conventional Commits; releases are cut by semantic-release (`rc` = prerelease, `main` = stable, tags `microvac-v*`).

Microvac-specific code lives in `server/src/microvac/` and `ui/src/microvac/`. Internal names stay identical to Paperclip (`@paperclipai/*` imports, `PAPERCLIP_*` variables) so upstream fixes keep merging: see [UPSTREAM.md](UPSTREAM.md).

The upstream development guide still applies: [doc/DEVELOPING.md](doc/DEVELOPING.md).

## License

MIT. See [LICENSE](LICENSE) and [CREDITS.md](CREDITS.md).
