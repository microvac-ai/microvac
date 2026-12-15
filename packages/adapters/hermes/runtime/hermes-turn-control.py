"""Stop the gateway turn of a Hermes session left behind by a dead client.

Runs inside the Hermes runtime (``paperclip-run-slot.py`` launches it with the
interpreter and bootstrap of ``hermes --print-runtime-command``), with the
``HERMES_HOME`` of the profile that owns the session.

Why: killing a ``hermes chat -q`` client (Microvac shutdown, cancellation,
timeout) only closes its websocket. The gateway keeps running the turn and its
tools keep writing in the workspace while the next run starts there (MON-1617:
commit ac53d88 created six minutes after the run was marked interrupted).

Usage: ``stop <session_id> [wait_sec]``. Prints one JSON line:
``{"sessionId", "found", "interrupted", "running"}``; ``running`` is the state
after the wait (``false`` = no live turn). Exit codes: 0 no live turn, 3 the turn
is still running after the wait, 2 the gateway could not be asked.
"""
from __future__ import annotations

import asyncio
import json
import sys
import time

from hermes_cli.gateway_client import GatewayClientError, GatewayRPCError, connect_gateway


async def stop(session_id: str, wait_sec: float) -> dict:
    result = {"sessionId": session_id, "found": True, "interrupted": False, "running": None}
    async with connect_gateway(sessions_only=True) as client:
        try:
            snapshot = await client.rpc("session.resume", session_id=session_id)
        except GatewayRPCError as exc:
            if str(exc) != "not_found":
                raise
            result.update(found=False, running=False)
            return result
        if snapshot.get("running"):
            await client.rpc("session.interrupt", session_id=session_id,
                             execution_generation=snapshot.get("execution_generation", 0))
            result["interrupted"] = True
        deadline = time.monotonic() + wait_sec
        while snapshot.get("running") and time.monotonic() < deadline:
            await asyncio.sleep(0.5)
            snapshot = await client.rpc("session.resume", session_id=session_id)
        result["running"] = bool(snapshot.get("running"))
    return result


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 3) or argv[0] != "stop":
        print("usage: stop <session_id> [wait_sec]", file=sys.stderr)
        return 64
    wait_sec = float(argv[2]) if len(argv) == 3 else 6.0
    try:
        result = asyncio.run(stop(argv[1], wait_sec))
    except (GatewayClientError, OSError, TimeoutError) as exc:
        print(json.dumps({"sessionId": argv[1], "error": f"{type(exc).__name__}: {exc}"}))
        return 2
    print(json.dumps(result))
    return 3 if result["running"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
