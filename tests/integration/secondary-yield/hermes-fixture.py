#!/usr/bin/env python3
"""Stand-in for Hermes: announce a session, then exercise the real hook."""
import importlib.util
import json
import os
import sys
import time
from pathlib import Path

session = "local-yield-fixture"
print(f"Session: {session}", file=sys.stderr, flush=True)
context = Path(os.environ["HERMES_HOME"]) / "paperclip-runs" / f"{session}.yield.json"
deadline = time.monotonic() + 20
while not context.exists() and time.monotonic() < deadline:
    time.sleep(0.05)
if not context.exists():
    raise SystemExit("yield companion was not written")
request = json.loads(context.read_text())
spec = importlib.util.spec_from_file_location("pg_deadline", os.environ["YIELD_HOOK"])
assert spec is not None and spec.loader is not None
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)
first = hook.on_transform_tool_result(result="first tool result", session_id=session)
second = hook.on_transform_tool_result(result="second tool result", session_id=session)
assert first and first.count("Consigne de cession du run secondaire") == 1, first
assert request["yieldDeadlineAt"] in first, first
assert second is None, second
print(json.dumps({"request": request, "first": first, "second": second}), flush=True)
if os.environ.get("YIELD_WAIT_FOR_STOP") == "1":
    while True:
        time.sleep(1)
