# Monitor capture experiment — not adopted

MON-1971; supports MON-1963 and PR #448. This is an isolated experiment, not production behavior. Do not merge this branch or #448 on this evidence.

Reference: `824367b785^` (`1bdf942b1c`). The actual service, execution-policy and guard files have empty diffs against that reference; transitive dependencies are not frozen. The experimental copy starts from the #451 candidate (`a89dcd1806`): it preserves the original receiver in `Reflect.get` and does not proxy primitive inputs. The CI guard receives the original actor and monitor before proxying. No route or scheduler is changed.

The focused tests compare board and agent outcomes for inherited private getters, identity-sensitive getters, primitives, extra functions, a transparent proxy, null, and a non-writable date. They exercise initial expired-date rejection, a live CI policy off/on with an inherited agent, the intentional first-date capture under later actor mutation, and indirect date reads. They are examples, not proof for arbitrary JavaScript inputs. Three tests failed on the #451 implementation and passed after the receiver and primitive changes.

This changes observable date read count/order and intentionally differs when later getters mutate the date. Getters can still read the source indirectly; a proxy can observe different traps or descriptors. Non-string date objects are outside the typed schema and are not proven equivalent: captured references can be mutated and coerced repeatedly. Dynamic non-date fields can still change between the guard and later use; this candidate does not fix that pre-existing TOCTOU. Further adversarial testing is required, including getter-driven CI field changes with the policy enabled, object coercion, and exotic proxy invariants. No claim of production equivalence or security approval is made.

Run: `pnpm exec vitest run server/src/services/issue-monitors-capture-experiment.test.ts --reporter=verbose --no-file-parallelism`. Independent cross-provider adversarial review is required before any adoption into #448.
