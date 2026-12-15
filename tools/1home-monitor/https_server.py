"""Optional public TLS endpoint in the monitor container. Login stays in Starlette."""

import ipaddress
import os
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

GCE_IP = ("http://169.254.169.254/computeMetadata/v1/instance/"
          "network-interfaces/0/access-configs/0/external-ip")


def resolve_ip(value):
    if value == "auto":
        request = Request(GCE_IP, headers={"Metadata-Flavor": "Google"})
        with build_opener(ProxyHandler({})).open(request, timeout=4) as response:
            value = response.read(64).decode().strip()
    ip = ipaddress.IPv4Address(value)
    if not ip.is_global or ip.is_multicast:
        raise ValueError("Očekujem javni IPv4.")
    return str(ip)


@contextmanager
def public_https(value, port):
    if port in (8080, 8443):
        raise SystemExit("Portovi 8080 i 8443 rezervirani su za HTTPS.")
    if not value:
        yield None
        return
    try:
        ip = resolve_ip(value)
    except (OSError, ValueError):
        print("HTTPS nije pokrenut. Provjeri MONITOR_PUBLIC_IP. Lokalni pristup ostaje dostupan.", flush=True)
        yield None
        return

    # No database credentials or MCP secrets are passed to the TLS process.
    env = {"PATH": os.environ["PATH"], "HOME": "/data", "XDG_DATA_HOME": "/data",
           "XDG_CONFIG_HOME": "/data/config", "PUBLIC_IP": ip, "APP_PORT": str(port)}
    process = subprocess.Popen(["caddy", "run", "--config", str(Path(__file__).with_name("Caddyfile"))],
                               env=env)
    try:
        print(f"HTTPS: https://{ip}:8443", flush=True)
        yield f"{ip}:8443"
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
