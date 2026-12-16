"""Online/offline status of 1Home servers over MCP.

Usage:
    python status.py [servers.json]   # check every server in the file

Exit code: 0 all fine, 1 a server or device is offline.
"""

import asyncio
import json
import logging
import re
import sys

from mask import mask_text, secrets_for
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.shared._httpx_utils import create_mcp_http_client

TIMEOUT_S = 20
TOOL = "system_overview"  # the only tool this code may call: A403 keys can also control devices
INCOMPLETE = "Nepotpun ili proturječan odgovor servera: broj i stanja uređaja nedostaju ili se ne slažu."
# A 1Home server with no devices sends null instead of empty lists and then fails its own output schema.
# The error names only the first null list it meets, and that changes from call to call.
NO_DEVICES = re.compile(r'/properties/devices/properties/(byIntegration|byType): .*has type "null", want "array"')


def summarize(overview: dict) -> dict:
    """Reduce a system_overview result to what the status report needs."""
    devices = overview.get("devices", {})
    by_status = devices.get("byStatus", {})
    offline = [
        p["name"]
        for p in overview.get("problems", [])
        if p.get("area") == "devices" and "offline" in p.get("message", "")
    ]
    total, online, not_online = devices.get("total"), by_status.get("online", 0), by_status.get("offline", 0)
    if total is not None and (total and not by_status or online + not_online > total):
        total = None
    return {
        "name": overview.get("system", {}).get("name", "?"),
        "total": total,  # None: the device count or states are missing or contradict each other
        "online": online,
        # a healthy server leaves "offline" out, so every device not counted as online is offline
        "offline_count": max(not_online, (total or 0) - online, len(offline)),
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
        summary = summarize(overview)
        if summary["total"] is None:
            return None, None, INCOMPLETE
        return summary, overview, None
    except Exception as e:
        while isinstance(e, ExceptionGroup):  # the SDK wraps errors in task groups
            e = e.exceptions[0]
        if NO_DEVICES.search(str(e)):
            return summarize({"devices": {"total": 0}}), None, None
        return None, None, f"{type(e).__name__}: {e}"


def quiet_client_logs() -> None:
    # the MCP SDK and HTTP clients can log redirect targets and tracebacks containing the server URL
    # disabling a parent is not enough: child loggers (mcp.client.*) still propagate to root
    for name in ("mcp", "httpx", "httpx2", "httpcore"):
        log = logging.getLogger(name)
        log.propagate = False
        log.handlers = [logging.NullHandler()]  # a handler stops logging's last-resort stderr output


async def check(server: dict, n: int) -> tuple[bool, list[str]]:
    """One server's report: (all fine, lines). Cron output is a log, so it never holds the URL or key."""
    try:
        hide = secrets_for(server["url"], server.get("token"))
    except Exception:  # one bad entry must not stop the report; the exception text may hold the URL
        return False, [f"[OFFLINE] server {n}: neispravan unos u popisu servera (url ili token)"]

    def show(value) -> str:
        return mask_text(str(value), hide)

    label = str(server.get("name") or "")
    if not label or show(label) != label:  # a name holding the host or key would say only ***
        label = f"server {n}"
    s, _, err = await probe(server)
    if err:
        return False, [f"[OFFLINE] {label}: {show(err)}"]
    if s["total"] == 0:
        return True, [f"[ONLINE ] {label} - BEZ UREĐAJA: server radi, ali u njemu još nema uređaja"]
    fine = s["offline_count"] == 0
    knx = ", ".join(show(k) for k in s["knx"])
    return fine, [
        f'[ONLINE ] {show(s["name"])} ({label}) - {"OK" if fine else "DEGRADED"}'
        f' - devices {s["online"]}/{s["total"]} online, KNX {knx}',
        *(f"            offline: {show(d)}" for d in s["offline_devices"]),
    ]


async def main(path: str) -> int:
    quiet_client_logs()
    with open(path, encoding="utf-8") as f:
        servers = json.load(f)
    results = await asyncio.gather(*(check(s, n) for n, s in enumerate(servers, 1)))
    for _, lines in results:
        print("\n".join(lines))
    return 0 if all(fine for fine, _ in results) else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="replace")  # a redirected Windows console may lack š, đ or ž
    sys.exit(asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "servers.json")))
