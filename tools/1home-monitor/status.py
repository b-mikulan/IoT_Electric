"""Online/offline status of 1Home servers over MCP.

Usage:
    python status.py [servers.json]   # check every server in the file

Exit code: 0 all fine, 1 a server or device is offline.
"""

import asyncio
import json
import sys

from mask import mask_json, mask_text, secrets_for
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.shared._httpx_utils import create_mcp_http_client

TIMEOUT_S = 20
TOOL = "system_overview"  # the only tool this code may call: A403 keys can also control devices


def summarize(overview: dict) -> dict:
    """Reduce a system_overview result to what the status report needs."""
    devices = overview.get("devices", {})
    by_status = devices.get("byStatus", {})
    offline = [
        p["name"]
        for p in overview.get("problems", [])
        if p.get("area") == "devices" and "offline" in p.get("message", "")
    ]
    return {
        "name": overview.get("system", {}).get("name", "?"),
        "total": devices.get("total"),  # None: the answer has no device count
        "online": by_status.get("online", 0),
        "offline_count": by_status.get("offline", 0),
        "offline_devices": offline,
        "knx": [f'{g["name"]}={g["state"]}' for g in overview.get("knx", {}).get("gateways", [])],
    }


async def fetch_overview(server: dict) -> dict:
    headers = {"Authorization": f'Bearer {server["token"]}'} if server.get("token") else None
    async with create_mcp_http_client(headers=headers) as http:
        async with streamable_http_client(server["url"], http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(TOOL, {})
    if result.is_error:
        raise RuntimeError(result.content[0].text if result.content else "tool error")
    if result.structured_content:
        return result.structured_content
    return json.loads(result.content[0].text)


async def probe(server: dict) -> tuple[dict | None, dict | None, str | None]:
    """Return (summary, overview, error); any failure to reach the server is an error."""
    try:
        overview = await asyncio.wait_for(fetch_overview(server), TIMEOUT_S)
        return summarize(overview), overview, None
    except Exception as e:
        while isinstance(e, ExceptionGroup):  # the SDK wraps errors in task groups
            e = e.exceptions[0]
        return None, None, f"{type(e).__name__}: {e}"


async def check(server: dict, n: int) -> tuple[str, dict | None, str | None]:
    summary, _, err = await probe(server)
    # cron output is a log: never the URL or key, also not inside an error message
    hide = secrets_for(server["url"], server.get("token"))
    return server.get("name") or f"server {n}", summary and mask_json(summary, hide), err and mask_text(err, hide)


async def main(path: str) -> int:
    with open(path, encoding="utf-8") as f:
        servers = json.load(f)
    results = await asyncio.gather(*(check(s, n) for n, s in enumerate(servers, 1)))

    bad = False
    for label, s, err in results:
        if err:
            bad = True
            print(f"[OFFLINE] {label}: {err}")
            continue
        state = "OK" if s["offline_count"] == 0 else "DEGRADED"
        bad |= state != "OK"
        print(f'[ONLINE ] {s["name"]} ({label}) - {state} - devices {s["online"]}/{s["total"]} online, KNX {", ".join(s["knx"])}')
        for d in s["offline_devices"]:
            print(f"            offline: {d}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "servers.json")))
