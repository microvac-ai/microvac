# 41. Quota readings come from Hermes itself

- Status: proposed
- Date: 2026-12-21
- Source: grill of 2026-12-21 (answered by Antoine), after Microvac was stopped for spending provider quota with no useful result
- Amends: ADR 0031 (its reading source only), ADR 0038 (the guard plugin's name)

## Context

ADR 0031 decided the quota budget: a threshold on the percent used of each provider window (5 h, weekly), a company default with a per-agent override, and a held run when the reading is unknown or stale. Its readings come from two sources, and neither fits a Hermes agent:

- the AI connection collector (`server/src/services/ai-connection-quota-collector.ts`) probes a connection the operator declares in Microvac. A `hermes_local` agent has none: Hermes logs in to the providers itself, and asking every operator to declare the same account a second time in Microvac is absurd;
- the Prometheus snapshot (`heartbeat/provider-quota-prometheus.ts`) depends on a `hermes-quota-exporter` service outside this repository, and only the secondary run admission reads it.

So a quota budget on a Hermes agent blocks every run (no reading, fail-closed), and the daily token caps are the only limit that stops it. Hermes Agent already reads the subscription quota with its own login and without spending tokens: `agent/account_usage.py` `fetch_account_usage(provider, read_only=True)` (Codex `wham/usage`, Anthropic OAuth usage, OpenRouter, plus a plugin hook). Its CLI `hermes usage --json` exposes part of it, without the account identity, and it may refresh the Codex token.

## Decision

- **The policy of ADR 0031 stays.** Only its reading source changes for `hermes_local` agents: Hermes itself, through the Microvac guard plugin.
- **The guard plugin is renamed `microvac-guard`** (was `paperclip-guard`). The adapter links `<profile>/plugins/microvac-guard`, removes the `paperclip-guard` link it owns, and writes `microvac-guard` into the profile's `plugins.enabled` (today an operator must enable it by hand).
- **The plugin adds a CLI command, `hermes microvac quota --json`.** It calls `fetch_account_usage(provider, read_only=True)` for each provider and credential of the profile, and prints one JSON object per account: provider, account identity, plan, fetched-at, and each window with its percent used, reset time and length. It never refreshes a token and never calls a model.
- **Microvac reads in two ways, both needed:**
  - **A poll every 5 minutes.** The server runs the command once per Hermes profile used by an agent with an active `quota_percent` policy, and sleeps otherwise (like the collector of MON-1719). The reading stays fresh while no agent runs, so the admission sees quota spent elsewhere (the operator's own Claude or Codex sessions, another tool) and resumes after the reset.
  - **A reading around each run.** A plugin hook reads the quota when a session starts and when it ends, and prints both readings on one tagged stderr line each; the adapter saves them on the run. The difference gives the percent of each window that the run used, so Microvac knows which agent spent what share of the quota.
- **Readings are company-scoped.** They are stored per company, keyed by Hermes profile, provider, account identity and window, so no new instance-wide exception is needed. Two companies on the same account each keep their own copy of the same reading.
- The quota budget admission (`heartbeat/quota-budget-admission.ts`) reads these readings for a `hermes_local` agent, matched by the agent's profile and provider. Missing or stale (older than 15 minutes) still means held, as ADR 0031 decided.

## Contract

The command and the run hook print the same snapshot object:

```json
{
  "version": 1,
  "fetchedAt": "2026-12-21T10:00:00Z",
  "accounts": [
    {
      "provider": "openai-codex",
      "identity": "acct_123",
      "plan": "plus",
      "error": null,
      "windows": [
        { "key": "5h", "label": "Session", "windowSec": 18000, "usedPercent": 42.5, "resetsAt": "2026-12-21T13:00:00Z" },
        { "key": "7d", "label": "Weekly", "windowSec": 604800, "usedPercent": 61, "resetsAt": "2026-12-25T00:00:00Z" }
      ]
    }
  ]
}
```

- `windowSec` and `resetsAt` are `null` when Hermes does not report them. Model-scoped windows (for example Anthropic's per-model weekly limit) are left out, so they never take the `7d` key.
- `identity` is the account principal Hermes reports, or `null` when it reports none. `error` is a short reason when that account could not be read; its `windows` is then empty.
- An account may carry its own `fetchedAt` timestamp when its measurement time differs from the envelope. Consumers use it for that account's windows; snapshots without it retain the envelope timestamp. An invalid account timestamp invalidates that account rather than making it appear fresh.
- `key` is `5h` or `7d` when `windowSec` is 18000 or 604800, else `<windowSec>s`, else the lowercased label. It matches the window keys of `quota_percent` policies.
- `hermes microvac quota --json` prints the snapshot on stdout and exits 0, even when some accounts carry an `error`. Any other exit or unparsable output means no reading. The poll keeps a short-lived, process-local category for command startup, timeout, exit, size and output failures; admission can report that category when it holds a run. It never includes command output or exception details. The diagnostic is lost on restart and does not change the stored reading or the fail-closed verdict.
- The run hook reads at the first `pre_llm_call` of the run (`on_session_start` does not fire on a `--resume`d session) and at `on_session_end`. It prints one line per phase on stderr: `MICROVAC_QUOTA ` followed by `{"phase":"start"|"end","snapshot":<snapshot>}`. When the hooks run inside the Hermes gateway, whose stderr never reaches the adapter, the hook appends the same lines to `paperclip-runs/<session>.quota.jsonl` and the run guard (`runtime/hermes-run-guard.py`) relays them on its own stderr at the end of the run. A custom `hermesCommand` that bypasses the run guard gets no per-run reading in gateway mode. The adapter keeps the first `start` and the last `end` and returns them as `resultJson.microvacQuota = { start, end }` (either may be absent).
- The profile key is the run's resolved `HERMES_HOME` (`runHermesHome(config)` in the Hermes adapter).

## Alternatives rejected

- Declaring an AI connection per Hermes account: the operator configures the provider login twice, and the two can drift.
- Keeping Prometheus as the source: an external service for data Hermes already has.
- `hermes usage --json` without a plugin: no account identity, one provider per call, and no read-only mode (it may rotate the Codex refresh token under a running agent).
- The poll alone: it cannot say which agent spent what.
- The per-run reading alone: no reading when nothing runs, so held agents never see the reset and quota spent outside Microvac goes unseen.
- A separate quota plugin: a second plugin to link and enable in every profile, for one command and one hook.

## Consequences

- The per-run share is approximate when several runs use the same account at once: their before/after windows overlap. Microvac records the readings as they are and does not split overlapping deltas.
- A run that stays under one reading interval of the provider (its usage endpoint updates with a delay) can show a 0 % share. The share is an attribution signal, not a ledger.
- Every profile must load `microvac-guard`. A profile that still lists only `paperclip-guard` loses the guard hooks until the adapter rewrites `plugins.enabled`, so the rename and that rewrite ship together.
- The command needs a Hermes release that has `fetch_account_usage` (mid-September 2026 or later). With an older Hermes the command fails, the reading is missing, and a quota budget holds the agent: the agent's budget tab must say why.
- Follow-up, not part of this ADR: a daily cap in percent of the quota, built on the per-run shares.
