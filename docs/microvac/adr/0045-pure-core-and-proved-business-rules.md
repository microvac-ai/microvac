# 45. A pure core, a thin shell, and proved business rules

- Status: accepted
- Date: 2026-12-26
- Amends: ADR 0044 (what "hexagonal" means inside a feature)

## Context

ADR 0044 asks for a hexagonal structure inside a plugin that has real business rules. A strict version is expensive here: the ports of `wake-queue` alone have 472 lines and 38 methods. The database is also used almost everywhere in the server, so a port for each query adds code and protects little.

Agents write most of the code. A test checks only the cases that somebody thought of. For rules about money or permissions, we want to know that no case breaks the rule.

## Decision

**1. Choose the structure from the content of the feature.**

| The feature has | Structure |
| --- | --- |
| Only reads and writes | Direct code. No layers. |
| Real business rules | A pure core in `domain/`, and a thin shell around it. |
| An access to the kernel, an external service, or two real implementations | The same, with a port for that access only. |

The shell loads the data, calls the core once, and writes the result. When a decision needs more data after a first answer, split it into two decisions. The modules that already have ports keep them.

**2. Inject dependencies with arguments.** The core receives values, and `now` is one of them. It receives no database, clock or service. The shell receives its dependencies as arguments of its factory. We use no injection container and no decorators. Cordis `inject` stays the mechanism between plugins.

**3. Prove the rules where an error is expensive:** money, permissions, limits. The rule is normal TypeScript with contracts in comments. [LemmaScript](https://docs.lemmascript.org) translates it to Dafny, and Dafny proves each contract for every possible input.

```ts
export function warningDue(policy: PolicyState): boolean {
  //@ verify
  //@ ensures \result ==> !hardStop(policy)
```

- `pnpm check:proofs` proves the files and then runs `tools/proofs/prove.test.mjs`. That test puts errors in the rules and requires the proof to fail.
- The check refuses the annotations that trust instead of prove (`assume`, `extern`, `havoc`, `skip`), imports, and functions without a contract.
- A contract is a business decision. To correct a failed proof, change the code. Change the contract only when the rule itself changes.
- The check starts in analysis: CI reports it and does not block. Antoine approves its promotion to blocking.

## What a proof does not say

- It covers `domain/decisions.ts` only. The conversion of database rows (`policy.ts`) and the shell are tested, not proved.
- It does not cover transactions or two requests at the same time. For those, use a model of the states (TLA+) or a check of real traces (Polygraph).
- It shows that the code follows the contract, not that the contract is what we want. Read the contracts in review.
- We trust LemmaScript and Dafny. LemmaScript is young (version 0.6), so its version is fixed. The contracts are comments: if we remove the tool, the code still works.

## First use: budgets

`domain/decisions.ts` holds the hard stop, the warning and the admission of new work. The proof covers these rules: spend at or above an enforced limit always stops work, a warning is never due together with a hard stop, and work starts only when every scope is open.

Writing the second contract showed a defect. When usage without a price already stopped the work, Microvac also created a warning. The comment in the code said that this could not happen.

## Alternatives

- **Strict hexagonal everywhere:** too many ports for the value, see the context.
- **Effect or a dependency injection container:** a new language for the whole team, or hidden wiring. Arguments are enough.
- **Property-based tests (fast-check):** useful for the shell and for code outside the limits of the prover. They try many inputs, not all.
- **Rules written directly in Dafny or Lean:** the proved code would not be the code that runs.
