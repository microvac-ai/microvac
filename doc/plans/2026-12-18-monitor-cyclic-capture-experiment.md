# Monitor cyclic capture: offline investigation, incomplete

This experiment supplements the prototype document in PR #448 at `501c93489f3b597017a61c6d1ac718068f6a14b7`. It does not modify or call the production service, route or scheduler and must not be merged as a production fix. Run it with Node 26.8.1:

```
node --test server/src/__tests__/monitor-composition-prototype/cycle-capture-limits.test.mjs
```

The native `structuredClone` shallow-copy and deferred-getter candidates each revisit an original getter through a cycle to the root and fail to preserve the root's identity. Eager spreading can run a later getter before reporting an earlier uncloneable function, unlike direct native cloning. The expired-date examples short-circuit before the unrelated getter; they are not a full error-order specification. Direct access to a function-valued extra property, inherited date or proxy succeeds in the fixture, whereas native clone rejects the function and proxy or drops the inherited date. The exact pre-snapshot *service* comparison is already recorded in PR #448's prototype document, not reproduced by this standalone fixture.

A deliberately restricted record walker seeds a WeakMap before descending and demonstrates one date read and root identity for the cyclic fixture. This is a feasibility demonstration, not a candidate for adoption: it mishandles functions, prototypes, arrays, dates, maps, sets, symbols, non-enumerable or inherited fields, proxy traps and property deletion/mutation; its assignment can invoke `__proto__` semantics. It does not model normalization, guard behavior, the actor, invalid dates, errors or time-of-check behavior. No general impossibility has been established. Running arbitrary getters and proxy traps is not a security boundary, and any actor snapshot must retain the authorization properties needed by the CI guard; #448 contains a concrete inherited-actor counterexample.

Concrete options requiring further executable comparison, without relaxing the contract:

1. Develop a graph-aware snapshot with identity memoization, explicit supported types and carefully specified traversal, then prove it against the actual pre-snapshot service including errors and authorization. Merely accepting the restricted walker would silently change the contract.
2. Retain the pre-snapshot execution model and find a service-level design that consumes the captured date without re-reading it, while preserving all remaining value reads and error order. This needs a real-service differential test; there is no verified implementation here.
3. Native clone before date validation preserves cycles but can execute unrelated getters before rejection; date validation before native clone reads the date twice. These are comparison baselines, not acceptable final solutions under the current requirements.

Independent preliminary adversarial review (Anthropic Claude Opus 5.5, cross-provider) found that the original counterexamples do not establish impossibility and identified the memoized-walker feasibility path, missing error/NaN/proxy and true pre-snapshot comparisons, and the risk of treating a standalone test as a production proof. The walker was added after that review; it has not received final adversarial review. The reviewer suggested more baselines and edge cases, which remain open. The ordinary server Vitest config includes `src/**/*.test.ts`, not this `.test.mjs`; the Node command above is required explicitly.

Next: extend the experiment with real-service differential tests and edge cases, develop a candidate if one meets the full contract, then independently review that final candidate. Do not adopt or merge based on these results.
