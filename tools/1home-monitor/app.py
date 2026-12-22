"""1Home monitor service: JSON API, status page and the scheduled check loop.

Run: MONITOR_SECRET_KEY=... python app.py
"""

import asyncio
import contextlib
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from auth import GuardMiddleware, Login
from checker import Checker
from https_server import public_https
from status import quiet_client_logs
from store import NETWORK_FIELDS, Store

STATIC = Path(__file__).with_name("static")
KEY_HINT = ('MONITOR_SECRET_KEY nije postavljen. Generiraj ga s:\n'
            '  python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"')


class BadRequest(Exception):
    pass


def _bad(msg: str) -> JSONResponse:
    return JSONResponse({"error": msg}, status_code=400)


async def _body(request: Request) -> dict:
    try:
        data = await request.json()
    except ValueError:
        raise BadRequest("Neispravan JSON.")
    if not isinstance(data, dict):
        raise BadRequest("Neispravan JSON.")
    return data


def _name(value) -> str:
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 100:
        raise BadRequest("Naziv je obavezan (1-100 znakova).")
    return value.strip()


def _url(value) -> str:
    # never echo the value back: error text must not contain a submitted URL
    if not isinstance(value, str):
        raise BadRequest("URL mora počinjati s http:// ili https://.")
    value = value.strip()
    try:
        parts = urlsplit(value)
        parts.port  # raises ValueError for a bad port
    except ValueError:
        raise BadRequest("URL nije ispravan.")
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise BadRequest("URL mora počinjati s http:// ili https://.")
    return value


def _token(value) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise BadRequest("API ključ mora biti tekst.")
    return value.strip() or None


def _network(data: dict) -> dict:
    values = {key: data[key] for key in NETWORK_FIELDS if key in data}
    if any(v is not None and not isinstance(v, bool) for v in values.values()):
        raise BadRequest("Za podatke o mreži odaberi Da, Ne ili Nepoznato.")
    return values


def _tag_name(value) -> str:
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 30:
        raise BadRequest("Naziv taga je obavezan (1-30 znakova).")
    return value.strip()


def _color(value) -> str:
    # strict #rrggbb: the page puts it straight into a style attribute
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise BadRequest("Boja taga mora biti u obliku #rrggbb.")
    return value.lower()


DUPLICATE_TAG = "Tag s tim nazivom već postoji."


def create_app(store: Store, checker: Checker, allowed_hosts: list[str], interval_s: int = 0) -> Starlette:
    login = Login(store)

    async def login_page(request):
        user = request.state.user
        if request.url.path == "/login" and user and not user.get("must_change_password"):
            return RedirectResponse("/", status_code=303)
        return FileResponse(STATIC / "login.html")

    def exists(cid: int) -> bool:
        return cid in store.connection_ids()

    async def availability(request):
        snapshot = store.availability()
        running = checker.running
        for item in snapshot["connections"]:
            item["running"] = item["id"] in running
        return JSONResponse(snapshot)

    async def list_connections(request):
        items = store.list_connections()
        for item in items:
            item["running"] = item["id"] in checker.running
        return JSONResponse(items)

    async def create_connection(request):
        try:
            data = await _body(request)
            name, url, token = _name(data.get("name")), _url(data.get("url")), _token(data.get("token"))
            network = _network(data)
        except BadRequest as e:
            return _bad(str(e))
        return JSONResponse(store.add_connection(name, url, token, **network), status_code=201)

    async def update_connection(request):
        cid = request.path_params["id"]
        try:
            data = await _body(request)
            name = _name(data["name"]) if "name" in data else None
            url = _url(data["url"]) if data.get("url") not in (None, "") else None
            token = _token(data.get("token"))
            network = _network(data)
        except BadRequest as e:
            return _bad(str(e))
        current = store.get_secret(cid)
        if current is None:
            return Response(status_code=404)
        # the same URL or key typed again is no change: keep the history, start no check
        url = None if url == current["url"] else url
        if url is not None and token is None and current["token"]:
            return _bad("Kod promjene URL-a upiši i API ključ.")
        token = None if token == current["token"] and url is None else token
        if not store.update_connection(cid, name=name, url=url, token=token, network=network):
            return Response(status_code=404)
        if url is not None or token is not None:
            checker.start([cid])  # the last status belongs to the old server; replace it now
        return Response(status_code=204)

    async def delete_connection(request):
        return Response(status_code=204 if store.delete_connection(request.path_params["id"]) else 404)

    async def connection_checks(request):
        cid = request.path_params["id"]
        if not exists(cid):
            return Response(status_code=404)
        overview, at = store.last_overview(cid) or (None, None)
        return JSONResponse({"checks": store.checks(cid), "overview": overview, "overview_at": at})

    async def check_all(request):
        checker.start()
        return JSONResponse({"started": True}, status_code=202)

    async def check_one(request):
        cid = request.path_params["id"]
        if not exists(cid):
            return Response(status_code=404)
        checker.start([cid])
        return JSONResponse({"started": True}, status_code=202)

    async def status(request):
        return JSONResponse({"running": sorted(checker.running), "last_full": checker.last_full,
                             "next_full": checker.next_full})

    async def list_tags(request):
        return JSONResponse(store.list_tags())

    async def create_tag(request):
        try:
            data = await _body(request)
            name, color = _tag_name(data.get("name")), _color(data.get("color"))
            return JSONResponse(store.add_tag(name, color), status_code=201)
        except BadRequest as e:
            return _bad(str(e))
        except ValueError:
            return _bad(DUPLICATE_TAG)

    async def update_tag(request):
        try:
            data = await _body(request)
            name = _tag_name(data["name"]) if "name" in data else None
            color = _color(data["color"]) if "color" in data else None
            found = store.update_tag(request.path_params["id"], name=name, color=color)
        except BadRequest as e:
            return _bad(str(e))
        except ValueError:
            return _bad(DUPLICATE_TAG)
        return Response(status_code=204 if found else 404)

    async def delete_tag(request):
        return Response(status_code=204 if store.delete_tag(request.path_params["id"]) else 404)

    def tag_connection(on: bool):
        async def handler(request):
            p = request.path_params
            return Response(status_code=204 if store.tag_connection(p["id"], p["tag_id"], on) else 404)
        return handler

    async def index(request):
        return FileResponse(STATIC / "index.html")

    @contextlib.asynccontextmanager
    async def lifespan(app):
        task = asyncio.create_task(checker.loop(interval_s))
        try:
            yield
        finally:
            task.cancel()

    routes = [
        Route("/login", login_page),
        Route("/password", login_page),
        Route("/api/session", login.session),
        Route("/api/login", login.login, methods=["POST"]),
        Route("/api/setup", login.setup, methods=["POST"]),
        Route("/api/logout", login.logout, methods=["POST"]),
        Route("/api/password", login.change_password, methods=["POST"]),
        Route("/api/admins", login.admins, methods=["GET", "POST", "PUT", "DELETE"]),
        Route("/api/status-account", login.status_account, methods=["GET", "PUT", "DELETE"]),
        Route("/api/availability", availability),
        Route("/", index),
        Route("/api/connections", list_connections, methods=["GET"]),
        Route("/api/connections", create_connection, methods=["POST"]),
        Route("/api/connections/{id:int}", update_connection, methods=["PATCH"]),
        Route("/api/connections/{id:int}", delete_connection, methods=["DELETE"]),
        Route("/api/connections/{id:int}/checks", connection_checks, methods=["GET"]),
        Route("/api/connections/{id:int}/check", check_one, methods=["POST"]),
        Route("/api/connections/{id:int}/tags/{tag_id:int}", tag_connection(True), methods=["PUT"]),
        Route("/api/connections/{id:int}/tags/{tag_id:int}", tag_connection(False), methods=["DELETE"]),
        Route("/api/tags", list_tags, methods=["GET"]),
        Route("/api/tags", create_tag, methods=["POST"]),
        Route("/api/tags/{id:int}", update_tag, methods=["PATCH"]),
        Route("/api/tags/{id:int}", delete_tag, methods=["DELETE"]),
        Route("/api/check", check_all, methods=["POST"]),
        Route("/api/status", status, methods=["GET"]),
        Mount("/static", StaticFiles(directory=STATIC, check_dir=False)),
    ]
    return Starlette(routes=routes, lifespan=lifespan,
                     middleware=[Middleware(GuardMiddleware, allowed_hosts=allowed_hosts, login=login)])


def main() -> None:
    key = os.environ.get("MONITOR_SECRET_KEY")
    if not key:
        print(KEY_HINT, file=sys.stderr)
        raise SystemExit(2)
    import uvicorn

    quiet_client_logs()

    port = int(os.environ.get("MONITOR_PORT", "3010"))
    hosts = os.environ.get("MONITOR_ALLOWED_HOSTS") or f"127.0.0.1:{port},localhost:{port}"
    store = Store(os.environ.get("MONITOR_DB_FILE", "/data/monitor.sqlite"), key)
    checker = Checker(store, concurrency=int(os.environ.get("MONITOR_CONCURRENCY", "10")))
    with public_https(os.environ.get("MONITOR_PUBLIC_IP", ""), port) as public_host:
        allowed = [h.strip() for h in hosts.split(",") if h.strip()]
        if public_host:
            allowed.append(public_host)
        app = create_app(store, checker, allowed, interval_s=int(os.environ.get("MONITOR_INTERVAL_S", "3600")))
        uvicorn.run(app, host=os.environ.get("MONITOR_BIND", "127.0.0.1"), port=port,
                    forwarded_allow_ips="127.0.0.1", proxy_headers=True)


if __name__ == "__main__":
    main()
