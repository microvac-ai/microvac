# 31. Quota budget: a per-window threshold on the provider account

- Status: accepted (grill MON-1618 closed; implementation per the MON-1618 plan)
- Date: 2026-12-12
- Source: grill MON-1618, batches 1 and 2 (answered by Antoine on 2026-12-12)

## Context

A budget policy only counts billed cents (`budget_policies.metric = billed_cents`, windows `calendar_month_utc` or `lifetime`). An agent on a Claude or ChatGPT subscription records `subscription_included` costs of 0 $, so no budget ever stops it. Microvac already reads, per provider window (5 h, weekly…), the percent used of the whole account (`AiConnectionUsageLimit.usedPercent`, `server/src/services/ai-connection-usage.ts`), but not per agent. Two mechanisms already read it: secondary run admission (fixed 70 % threshold, fail-closed on an unknown or stale reading) and the provider limit wait (holds new runs while the account is out of allowance, until the reset).

## Decision

- A **quota budget** is a threshold on the percent used of the provider account an agent's run would use, not a share of the quota reserved to one agent. « 60 % » means: the agent starts no new run while the account's window is at or above 60 %.
- Each provider window has its own threshold (for example 5 h at 80 %, weekly at 60 %). A window without a threshold is not checked.
- At the threshold, the run in progress finishes; new runs of the agent are queued and start on their own after the window resets, through the same path as the provider limit wait. No decision card.
- When the reading is unknown or stale (failed probe, account that reports no quota, such as an API key), the run is held, fail-closed, like a secondary run. The reason is shown on the agent and its queued runs.
- The threshold is set per agent, with a company default; an agent's own threshold for a window replaces the default for that window.
- An agent in router mode (a pool of accounts) skips the members at or above the threshold; it waits only when every member is at or above it, until the earliest reset.
- The quota budget and the dollar budget are independent: both apply, and the first one reached stops the agent. Neither changes the other's evaluation.
- The company default is set on the Budgets page; the agent's threshold on its budget tab, which shows the current percent of each window and its next reset.

## Alternatives rejected

- A share of the quota reserved per agent: Microvac would have to attribute the account's percent to agents from their tokens, which is imprecise when several agents share one account at the same time.
- One threshold for all windows: a weekly window near its limit and a 5 h window near its limit call for different margins.
- Allowing the run when the reading is missing: Antoine chose to block, so a quota budget never lets a run through unchecked.
- A threshold per project or only per company: the agent is the unit that starts runs; a company default covers the common case.
- Holding a router agent as soon as one member is over its threshold: it would waste the allowance left on the other accounts.
- Folding quota into the dollar budget (a price per percent): subscription quota has no reliable price.

## Consequences

- Admission needs a fresh, saved reading per account, read synchronously in the claim transaction; today the secondary quota gate has no production source (`setSecondaryRunQuotaGate` is never called), so a collector of account readings is part of the work.
- A quota budget on an agent whose account cannot report quota blocks every run of that agent: the UI must say so when the budget is saved.