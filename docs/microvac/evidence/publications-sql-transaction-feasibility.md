# Publications: SQL transaction feasibility

Scope: evidence for the next boundary design, not an implementation or an approved security design. Baseline: rc `3f8048daee2c3779e2fe7d5ac0c50a2c250ff59c`; rejected candidate [PR 546](https://github.com/microvac-ai/microvac/pull/546), head `0c81fdc218e3897f08d1703ab0280fa41a8118d2`. No production privilege, schema or data was changed or inspected.

## Findings and reproducible experiment

On 2027-01-02, the accompanying `publications-sql-probe.sql` ran successfully against a fresh, network-disabled Docker container from the locally available `postgres:17.8-alpine` image. It uses synthetic tables, not Microvac migrations or service code. Reproduce in a disposable environment only, with the image already available:

```sh
docker run -d --rm --name publications-sql-probe --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.8-alpine
docker exec -i publications-sql-probe psql -U postgres -d postgres -X -f - < docs/microvac/evidence/publications-sql-probe.sql
docker stop publications-sql-probe
```

Wait for the server to be ready before executing the second command; a startup failure is not a pass. Never run this script on a shared database: it creates roles and schemas and grants privileges. Use a fresh container on every attempt. The container has no published port, network or persistent volume. Trust authentication is confined to this disposable, network-disabled environment.

Observed PostgreSQL `17.8`, x86_64 Alpine. The isolated administrator `postgres` was superuser, CREATEROLE and CREATEDB; the created `pub_probe` role had none of those attributes and NOLOGIN. `has_table_privilege` returned publication UPDATE true and direct audit INSERT false; `has_function_privilege` returned audit function EXECUTE true. An attempted direct audit INSERT was denied. An UPDATE and a `SECURITY DEFINER` audit insert on the same connection were both removed by ROLLBACK and both persisted by COMMIT. The same role then updated the publication without invoking the audit function: the update succeeded and audit count remained one. The script raises an error if these observations change. This proves SQL transaction participation and disproves automatic mandatory audit for that privilege arrangement, not the safety of a production design.

The demo function accepts an arbitrary actor: it does not bind authenticated actor, action, company, or publication authorization. It is not a deployable audit port. `SECURITY DEFINER` requires controlled ownership, restricted EXECUTE, a safe search path, narrow inputs and a full security review. It does not isolate malicious code that also holds the host's unrestricted DB credentials. No claim is made that the runtime can create roles, set roles, use this function, or restrict credentials. The roles above are only the roles actually inspected in the disposable cluster; real deployment role memberships, inherited/PUBLIC grants, object ownership, RLS and migration/runtime credentials remain unknown. `doc/DATABASE.md:107-120` permits separate runtime and migration URLs but does not establish their effective grants. ADR 0003 treats in-process plugins as trusted, not sandboxed. A TypeScript interface alone is not a SQL security boundary.

## Current mutation and transaction inventory

Evidence is static inspection of the pinned rc; rows do not claim concurrent behavior has been dynamically proved. Line references refer to that revision.

| Path | Writes and transaction boundary | Concurrency / side effects |
| --- | --- | --- |
| `publications/routes.ts:110-115`, `publications/port.ts:335-393` | `start-validation`: row lock by company/id, version check, guarded status/approvals/version update and activity insert in one `db.transaction`. | Same expected version conflicts after another committed update; flush of buffered activity follows commit (`port.ts:194-243`). Start does not directly update an author task. |
| `port.ts:301-332,834-852` | Create plus activity in one transaction per item; bulk calls create separately. | Bulk is not one atomic transaction. |
| `port.ts:405-493,863-897` | Verdict: locked/versioned publication update, `publication_verdicts` insert, possible issue creation/update and activity in one transaction. Bulk decisions are per item. | Task wake and activity publication occur after commit; the wake is only for a newly created task. |
| `port.ts:496-831` | Outcome, plan, cancel/restore, propose/set/advance date and content update each use their own publication transaction and activity write. | These paths contend with validation on publication row/version; verify each path's exact guard and event behavior before extraction. |
| `author-task.ts:181-259`, `author-task-scan.ts:47-69` | Verdict calls `ensureAuthorTask` with its transaction. The recovery scan calls the same function with the base DB, outside that verdict transaction. It reads pending publications/verdicts then creates or updates an issue. | Partial unique issue index and conflict handling avoid duplicate active tasks for the origin; they do not prove the latest description under every interleaving. Recomputed descriptions may race; test concurrent scan/verdict/resubmission explicitly. |
| `due-wake-scan.ts:44-65` | A transaction locks the publication, rechecks due state and inserts a wake issue. | It can contend with publication mutations; unique issue constraints control duplicate creation, not all cross-path invariants. |

`start-validation` changes status out of `in_production`; it does not itself close an existing author task. A scan can read previously pending work while a submission proceeds. Neither the inventory nor a sequential stale-version test establishes the final issue description or all concurrency outcomes. `transaction-rollback.test.ts:142-159` tests a sequential stale version; `post-commit-publish.test.ts:95-137` tests buffering structurally. Neither proves a real concurrent two-session interleaving or an end-to-end deferred commit failure for the proposed plugin port. Audit live-event publication is best-effort after commit, not a durable outbox or exactly-once delivery.

## Options for the next design

1. Keep the existing host-owned transaction and audit, moving no authority yet. This preserves current behavior but does not satisfy ADR 0044's eventual ownership target. It is a baseline, not the extraction.
2. A host-owned unit of work with narrowly typed publication and issue operations and host-bound actor/audit could share one transaction. Its detailed contract must avoid accepting arbitrary transitions, actor claims, or unrestricted callbacks. Prove provenance, authorization and atomicity; no such sufficient generic port is demonstrated here.
3. A DB role restricted to plugin tables plus carefully owned core functions can participate in a transaction, as the synthetic experiment shows. Direct publication UPDATE does not enforce audit, and a core task operation needs its own authority and ordering. Prove effective deployed role grants, actor binding, privilege management, safe function ownership, pool behavior and untrusted-code limitations before considering it. Never grant such privileges in production as part of this investigation.

No option is selected as implementation-ready. In particular, access to a transaction handle alone cannot establish least privilege or force an audit. Before an extraction, design and execute application-level PostgreSQL tests using actual migrations and at least two controlled connections: same-version competing writes with observed lock and one audit, verdict versus submission, recovery scan versus verdict/task updates, deferred commit failure and missing audit permission, isolation of companies, and post-commit event failure. Test the actual supported runtime and migration roles without exposing credentials. Resolve the author-task description race and ownership/provenance findings in PR 546; run a fresh independent cross-review on the resulting boundary.
