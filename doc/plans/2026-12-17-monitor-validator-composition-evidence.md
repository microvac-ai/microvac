# Monitor validator composition: executable evidence

Scope: MON-1904, based on the test-only changes in PR #436. This is an experiment, not a production validator-composition implementation or a security approval.

## Observations

| Question | Evidence | Boundary |
| --- | --- | --- |
| Mandatory CI validator and multiple validators | `server/src/services/issue-monitors.test.ts` exercises a locally defined composition against the real `prepareIssueMonitorUpdate`, including missing CI validator, a second validator, and short-circuiting. | The composition replaces an imported module in the test. Reference identity rejects a wrapper and does not attest a substituted module. It is not a production fail-closed composition. |
| HTTP ordering and policy | `server/src/__tests__/issue-execution-policy-routes.test.ts` exercises the child route with an injected experimental composition and a policy store mounted after route construction. Unauthorized requests receive 403; authorized requests show CI or second-validator 422 as the policy changes. | Creation is mocked. This does not prove a production injection seam or database rollback. |
| Mutation between validators | Service tests show that changing the monitor or actor inside a validator can affect subsequent behavior; experimental copies prevent the mutations in the tested scenarios. Copying the list also prevents removal after construction. | These are prototypes in individual tests, not one integrated production contract; they do not prevent external side effects. |
| Disabled plugin versus absent package | `server/src/microvac/pr-ci-monitor/agent-ci-guard.test.ts` exercises loading the guard in a separate process with its package absent and present. Policy tests independently exercise the runtime policy. | Module loading is tested, not startup of the installed server. An inactive policy is not proof that the package is absent. |
| Database effects and replay | `server/src/__tests__/privacy-production-review.test.ts` exercises the private visibility PATCH against PostgreSQL. `server/src/services/native-runtime/task-monitor.integration.test.ts` checks refusal and idempotent replay on the native monitor path. | The PATCH returns 422 while a personal private project and owner membership persist; the issue remains unchanged. This is not a complete rollback. The native monitor path's observations must not be generalized to PATCH. |
| Isolated graph | `server/vitest.monitor-isolated.config.ts` runs selected tests without the global Vitest setup. | Individual tests explicitly register monitor kinds where needed; this does not prove all production startup paths. |

## Handoff to MON-1903

The missing production decision is how real route and service entry points receive one explicit composition, how the mandatory CI validator is identified independently of mutable or substituted test inputs, and how startup fails closed if it is unavailable. The PATCH side effect occurs before refusal and must be addressed or explicitly accounted for before claiming rollback. Preserve dynamic policy reads and authorization-before-validation while testing the actual integration. An independent Miki security review is required before merging a security change. The tests in this PR alone neither implement nor approve that change.
