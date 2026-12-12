# Secondary-run yield integration

This opt-in test starts the actual Microvac application on an ephemeral loopback
port and a disposable embedded PostgreSQL database. It inserts a secondary run
and a waiting primary, calls the real yield service, reads the persisted request
through the real HTTP route, and starts the real company-os wrapper. The wrapper
polls that HTTP route using a fixture run JWT and writes the session companion;
the real `pg_deadline` hook must append the deadline once and only once to two
successive tool results.

The wrapper and hook are read directly from company-os merge commit
`559e2fc32844bdaa04972839fd04fcfd07578862` (PR #164), not the checkout's
working tree. The commit must exist in the local company-os Git repository.

Prerequisites: Python 3, Git, Node and pnpm; embedded PostgreSQL must work on the
host. Run from the Microvac repository root:

```sh
node scripts/agent-preflight.mjs
COMPANY_OS_REPO=/path/to/company-os node --import ./server/node_modules/tsx/dist/loader.mjs tests/integration/secondary-yield/run.ts
```

A successful diagnostic run ends with `PASS diagnostic`: this confirms the
observed refusal, not successful continuation. The server and database are
shut down on exit.
The script removes inherited `PAPERCLIP_*` and `MICROVAC_*` settings, uses a
fresh home, temporary signing key, loopback listener and isolated storage. It
never uses an existing instance or database.

Simulated: the Hermes executable and its gateway/tool cycle are replaced by
`hermes-fixture.py`, which announces a session and invokes the hook twice. The
primary and secondary runs are database fixtures; no real agent/model is run.
The decision wake callback is a no-op and bundled plugin auto-install is disabled
by the existing test-server helper. The HTTP server, database, yield service,
wrapper, watcher, companion file and hook are real. Authentication uses a JWT
minted for the fixture agent and run, not a production credential.

The fixture registers its spawned wrapper as the live legacy process, advances
only the coordinator's clock to the persisted deadline, and exercises the real
stop path and coordinator. Before the deadline no stop occurs; at the deadline
the wrapper is terminated and one primary continuation is queued. A repeat
coordinator tick creates no additional continuation. The waiting primary is a
fixture deleted after making the request; this test does not prove its dispatch.

For an issue-scoped predecessor, real dispatch currently cancels that continuation
with `execution_reconciliation_required`; the process adapter's marker is absent.
The diagnostic asserts this observed failure. Do not treat it as proof of the
requested successful continuation. The script manually registers the process;
it does not prove the real adapter started the predecessor, real-clock scheduling,
workspace preservation, real Hermes gateway integration, or production setup.
