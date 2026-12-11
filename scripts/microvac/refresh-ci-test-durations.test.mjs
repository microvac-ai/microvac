import assert from "node:assert/strict";
import test from "node:test";
import { parseDurations } from "./refresh-ci-test-durations.mjs";

test("keeps the longest passed duration of each file, prefixed with its package dir", () => {
  const logs = [
    "2026-12-11T00:24:05Z  \x1b[32m✓\x1b[39m  @paperclipai/server  src/a.test.ts (3 tests) 492ms\n"
      + "2026-12-11T00:24:06Z  ✓  @paperclipai/db  src/b.test.ts (1 test | 1 skipped) 1200ms\n"
      + "2026-12-11T00:24:07Z  ✗  @paperclipai/server  src/c.test.ts (2 tests) 900ms\n",
    "2026-12-11T00:30:00Z  ✓  @paperclipai/server  src/a.test.ts (3 tests) 800ms\n"
      + "2026-12-11T00:30:01Z  ✓  @paperclipai/unknown  src/d.test.ts (1 test) 10ms\n",
  ];
  assert.deepEqual(parseDurations(logs, { server: "server", db: "packages/db" }), {
    "packages/db/src/b.test.ts": 1200,
    "server/src/a.test.ts": 800,
  });
});

test("prefers the timing reporter's wall time over Vitest's per-file figure", () => {
  const logs = [
    "2026-12-11T00:24:05Z  ✓  @paperclipai/server  src/a.test.ts (3 tests) 5721ms\n"
      + '2026-12-11T00:24:05Z PAPERCLIP_TEST_TIMING {"version":1,"file":"server/src/a.test.ts","durationMs":14442}\n'
      + '2026-12-11T00:24:06Z PAPERCLIP_TEST_TIMING {"version":1,"file":"server/src/b.test.ts","durationMs":900}\n'
      + "2026-12-11T00:24:07Z PAPERCLIP_TEST_TIMING {truncated\n",
  ];
  assert.deepEqual(parseDurations(logs, { server: "server" }), {
    "server/src/a.test.ts": 14442,
    "server/src/b.test.ts": 900,
  });
});
