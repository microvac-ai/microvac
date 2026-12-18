# Monitor capture experiment — do not merge or deploy

The reference is `824367b785^` (`1bdf942b1ce7c9f7539f36e5320d3c3b85d4b6b8`). At this workspace revision, `git diff 824367b785^ -- server/src/services/issue-monitors.ts server/src/services/issue-execution-policy.ts server/src/microvac/pr-ci-monitor/agent-ci-guard.ts` is empty. The executable reference is the unchanged service, not a reconstruction; its transitive dependencies are not frozen by this check.

Run: `pnpm exec vitest run server/src/services/issue-monitors-capture-experiment.test.ts --reporter=verbose --no-file-parallelism`.

The candidate is a standalone copy of the service function: it captures the date at the original first read, runs the existing guard on the original, then passes a proxy which returns that date to the existing limiter and normalizer. It does not modify the original, route or scheduler. This is not the previous WeakMap experiment and is not production-ready.

## Findings and scope

- An expired date rejects before other properties in both. Ordinary values and the selected extra function, inherited property, self-cycle, transparent proxy and null fixtures have equal return/error outcomes for board and agent. This is example coverage, not equivalence for all objects or proxy traps.
- The selected CI guard refusal remains the same. The selected mutation fixture ends with the same mutation and result. These are bounded cases, not a proof of all actor guards or mutations.
- A logging date getter demonstrates a fundamental observable difference: the reference reads it repeatedly and the candidate once. Thus preserving the exact observable getter order and suppressing those reads cannot both hold for arbitrary getters. A future-then-past date additionally produces different results; this is the intended capture behavior but is not full reference compatibility.
- A notes getter closing over the original source reads its date itself. This indirect source access occurs despite the proxy. The experiment does not claim one total read, only interception of accesses through the proxy after the guard.
- The proxy introduces different receiver identity, trap interactions and ECMAScript proxy invariant risks. The guard receives the original object and can also read it. Those remain unbounded and are not proven safe.

## Conclusion and next step

Not conformant to exact observable compatibility for arbitrary getters; do not adopt, merge or use this result to merge PR #448. For the dependent work, define the actual input boundary (for example a schema-parsed plain data object), explicitly decide whether the first-date snapshot may change dynamic getter behavior, and test that boundary including guard inputs and error ordering. Only then develop a production candidate and obtain the requested independent cross-provider adversarial review before adoption. No such review is claimed here.
