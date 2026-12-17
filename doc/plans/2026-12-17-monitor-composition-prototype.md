# Monitor composition prototype: work in progress

This experiment is under `server/src/__tests__/monitor-composition-prototype` and is not connected to production. It shares one composition between two small test-only entry points. A further test-only adapter runs the composition before the real `prepareIssueMonitorUpdate`; this observes the real service result but does not inject the composition into that service, which still calls its guard separately. The HTTP route remains a fixture, not the real issue route. These results do not prove authorization, company isolation, transactions, or production integration. The route uses a fixed injected actor, not authentication. Do not merge this draft as a completed security design.

The composition captures its validator list and clones actor and monitor for each synchronous validator. The actual CI guard is mandatory by reference. This relies on a trusted module loader and does not attest the module against substitution. Cloneability, synchronous validator behavior, and policy source validity remain unproven assumptions.

The isolated Vitest config has no global setup. Tests exercise the actual guard and global policy store before and after the store is mounted. A disabled policy is not a disabled plugin and is not a physically absent package. The latter was tested separately in `agent-ci-guard.test.ts` in PR #436: absence causes module loading to fail, not a demonstrated server startup guarantee.

PR #436 also observes a PATCH refusal after private project and membership side effects; it does not demonstrate rollback. This experiment neither corrects that behavior nor proves startup or rollback safety. The scheduler and production paths remain unchanged.

## Independent adversarial review

A bounded independent review identified: test-only entry points cannot establish real route and service integration; original HTTP fixture trusted request actor; validator list verification before copying could be defeated by an overridden list method or iterator; the first tests did not typecheck; the first policy test used only a local variable; and missing package, asynchronous validators, cloning and module identity remain limits. The actor now comes from the test fixture, the copied list is checked, missing arguments were added, and the real policy store has a separate test. The tests still do not cover actual integration or startup and are not security approval. Follow-up review is needed after a real integration seam is designed.
