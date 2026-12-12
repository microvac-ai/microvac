#!/usr/bin/env node
// Archify prepare image probe (MON-1483, tranche 2/3 of MON-1449).
//
// Runs inside the built Microvac target image (never in the dev sandbox,
// which has no usable Docker daemon — see scripts/archify/target-image-boot-
// smoke.sh) and exercises the real `runArchifyPrepare()` wiring: no mocked
// `checkAvailability`/`runExecutor`, the actual compiled service code. This
// is the "call it from outside a unit test" proof the tranche asked for,
// even though it is a CLI probe rather than an HTTP route — no route exists
// yet that accepts a company id and triggers Archify (left to MON-1484,
// which defines who/what may trigger an analysis run).
//
// Imports the *compiled* dist module directly: this script has no `archify`
// CLI, no bwrap, and no server bootstrap (no DB connection, no HTTP
// listener) available or needed. `runArchifyPrepare` checks availability
// before creating any snapshot or touching the filesystem it would need
// `archify`/bwrap for, so this probe never actually has to run either.
//
// Prints one JSON line: either
//   {"ok":false,"reason":"...","detail":"..."}   (fail-closed refusal)
// or
//   {"ok":true, ...ArchifyExecutorRunResult fields}  (isolation ran)
// scripts/archify/target-image-boot-smoke.sh asserts on this output; it
// must never see the probe crash, hang, or print something that is neither
// shape (which would mean an unconfined fallback slipped through).
import { runArchifyPrepare } from "../dist/services/archify-prepare.js";

const companyId = process.argv[2];
if (!companyId) {
  console.error("usage: node archify-prepare-image-probe.mjs <companyId>");
  process.exit(2);
}

const result = await runArchifyPrepare({ companyId });
console.log(JSON.stringify(result));
