import assert from "node:assert/strict";
import test from "node:test";
import { parseDurations, parseLaneScales } from "./refresh-ci-test-durations.mjs";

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

test("scales each lane's file weights to its measured wall time, relative to the general server lane", () => {
  const logs = [
    "2026-12-15T07:40:00Z \n2026-12-15T07:40:00Z [ci-tests] general-server-without-chat: 2 files\n"
      + '2026-12-15T07:41:00Z PAPERCLIP_TEST_TIMING {"version":1,"file":"server/src/a.test.ts","durationMs":30000}\n'
      + '2026-12-15T07:41:00Z PAPERCLIP_TEST_TIMING {"version":1,"file":"server/src/b.test.ts","durationMs":10000}\n'
      + "2026-12-15T07:41:01Z    Duration  10.00s (tests 60%, import 30%)\n"
      + "2026-12-15T07:41:02Z \n2026-12-15T07:41:02Z [ci-tests] general-workspaces-a: 3 files\n"
      + "2026-12-15T07:41:03Z  ✓  @paperclipai/ui  src/c.test.ts (1 test) 1000ms\n"
      + "2026-12-15T07:41:03Z  ✓  paperclipai  src/d.test.ts (1 test) 500ms\n"
      + "2026-12-15T07:41:04Z    Duration  3.00s (tests 40%)\n"
      + "2026-12-15T07:41:05Z  ✓  @paperclipai/ui  src/e.test.ts (1 test) 500ms\n"
      + "2026-12-15T07:41:06Z    Duration  5.00s (import 59%, environment 20%)\n",
  ];
  const packageDirs = { server: "server", ui: "ui" };
  const durations = parseDurations(logs, packageDirs);
  // server: 10 s of wall for 40 s of weight (0.25); workspaces-a: 8 s for 1.5 s
  // of known weight (cli/ is outside packageDirs, so d.test.ts is not counted).
  assert.deepEqual(parseLaneScales(logs, durations, packageDirs), {
    "general-server-without-chat": 1,
    "general-workspaces-a": 21.33,
  });
});
