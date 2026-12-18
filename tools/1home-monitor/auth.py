"""Login, expiring sessions and permissions for the single-process monitor."""

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import time
from collections import deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, RedirectResponse, Response

from store import Store

SESSION_SECONDS = 8 * 3600
PUBLIC = {"/login", "/static/login.js", "/static/theme.js", "/static/style.css",
          "/api/session", "/api/login", "/api/setup"}
READ = re.compile(r"/api/(status|connections|tags|connections/[0-9]+/checks)")
CHECK = re.compile(r"/api/(check|connections/[0-9]+/check)")


def password_hash(password: str, salt: bytes | None = None) -> tuple[bytes, bytes]:
    salt = salt or secrets.token_bytes(16)
    return salt, hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=3, maxmem=64 << 20)


def error(message, status=403):
    return JSONResponse({"error": message}, status_code=status)


def local(request):
    return request.url.scheme == "http" and request.url.hostname in ("localhost", "127.0.0.1", "::1")


def cookie(request):
    return "__Host-onehome" if request.url.scheme == "https" else "onehome_local"


async def credentials(request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 4096:
            return {}
        data.extend(chunk)
    try:
        body = json.loads(data)
        if isinstance(body, dict) and all(isinstance(v, str) and len(v) <= 256 for v in body.values()):
            for value in body.values():
                value.encode("utf-8")
            return body
    except (ValueError, RecursionError):
        pass
    return {}


class Login:
    def __init__(self, store: Store):
        self.store = store
        self.sessions = {}
        self.attempts = deque()
        self.lock = asyncio.Lock()  # bound simultaneous scrypt memory usage on small VMs

    def current(self, request):
        token = request.cookies.get(cookie(request))
        session = self.sessions.get(token)
        if session:
            expires, origin, user = session
            if expires <= time.monotonic():
                self.sessions.pop(token)
            elif origin == request.state.origin:
                return user
        return None

    async def session(self, request):
        return JSONResponse({"user": request.state.user, "configured": self.store.has_users(),
                             "local": local(request)})

    async def status_account(self, request):
        """Only the admin may enable, rotate or disable the shared status login."""
        if request.method in ("GET", "HEAD"):
            return JSONResponse({"enabled": self.store.user("status") is not None})
        password = (await credentials(request)).get("password", "") if request.method == "PUT" else None
        if password is not None and len(password.strip()) < 15:
            return error("Odaberi lozinku od najmanje 15 znakova.", 400)
        async with self.lock:
            new_hash = None
            if password is not None:
                for name in ("admin", "pregled"):
                    account = self.store.user(name)
                    _, digest = await asyncio.to_thread(password_hash, password, account["salt"])
                    if hmac.compare_digest(account["password_hash"], digest):
                        return error("Upotrijebi drugu lozinku za vanjski pristup.", 400)
                new_hash = await asyncio.to_thread(password_hash, password)
            self.store.set_status_account(new_hash)
            self.sessions = {k: v for k, v in self.sessions.items() if v[2]["role"] != "limited"}
        return Response(status_code=204)

    async def setup(self, request):
        if not local(request) or self.store.has_users():
            return error("Početno postavljanje nije dostupno.")
        data = await credentials(request)
        admin, viewer = data.get("admin", ""), data.get("pregled", "")
        if min(len(admin.strip()), len(viewer.strip())) < 15 or admin == viewer:
            return error("Odaberi dvije različite lozinke od najmanje 15 znakova.", 400)
        async with self.lock:
            if self.store.has_users():
                return error("Računi već postoje.", 409)
            first = await asyncio.to_thread(password_hash, admin)
            second = await asyncio.to_thread(password_hash, viewer)
            if not self.store.initialize_users(first, second):
                return error("Računi već postoje.", 409)
        return Response(status_code=204)

    async def login(self, request):
        data = await credentials(request)
        name = data.get("username", "").strip().lower()
        password = data.get("password", "")
        ip = request.client.host if request.client else ""
        now = time.monotonic()
        while self.attempts and self.attempts[0][0] <= now - 60:
            self.attempts.popleft()
        if len(self.attempts) >= 60 or sum(addr == ip for _, addr in self.attempts) >= 8:
            return error("Previše pokušaja. Pokušaj ponovno za minutu.", 429)
        self.attempts.append((now, ip))
        async with self.lock:
            account = self.store.user(name)
            salt = account["salt"] if account else secrets.token_bytes(16)
            _, digest = await asyncio.to_thread(password_hash, password, salt)
        if not account or not hmac.compare_digest(account["password_hash"], digest):
            return error("Pogrešno korisničko ime ili lozinka.", 401)
        self.sessions.pop(request.cookies.get(cookie(request)), None)
        now = time.monotonic()
        self.sessions = {k: v for k, v in self.sessions.items() if v[0] > now}
        if len(self.sessions) >= 256:
            self.sessions.pop(next(iter(self.sessions)))
        user = {"username": name, "role": account["role"]}
        token = secrets.token_urlsafe(32)
        self.sessions[token] = (now + SESSION_SECONDS, request.state.origin, user)
        response = JSONResponse(user)
        response.set_cookie(cookie(request), token, max_age=SESSION_SECONDS, httponly=True,
                            secure=request.url.scheme == "https", samesite="strict")
        return response

    async def logout(self, request):
        self.sessions.pop(request.cookies.get(cookie(request)), None)
        response = Response(status_code=204)
        response.delete_cookie(cookie(request), secure=request.url.scheme == "https",
                               httponly=True, samesite="strict")
        return response


class GuardMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, allowed_hosts: list[str], login: Login):
        super().__init__(app)
        self.allowed = {h.lower() for h in allowed_hosts}
        self.login = login

    async def dispatch(self, request, call_next):
        host = request.headers.get("host", "").lower()
        if host not in self.allowed or len(request.headers.getlist("host")) != 1:
            return error("Nedopušten host.")
        request.state.origin = f"{request.url.scheme}://{host}"
        if request.url.scheme != "https" and not local(request):
            return error("Potreban je HTTPS.")
        read = request.method in ("GET", "HEAD")
        if not read and request.headers.getlist("origin") != [request.state.origin]:
            return error("Nedopušten izvor zahtjeva.")
        path = request.scope["path"]
        user = request.state.user = self.login.current(request)
        if path not in PUBLIC:
            if not user:
                if path == "/" and read:
                    return RedirectResponse("/login", status_code=303)
                return error("Potrebna je prijava.", 401)
            if user["role"] != "admin":
                if read:
                    allowed = (path == "/" or path.startswith("/static/")
                               or (user["role"] == "viewer" and READ.fullmatch(path))
                               or (user["role"] == "limited" and path == "/api/availability"))
                else:
                    allowed = request.method == "POST" and (path == "/api/logout" or CHECK.fullmatch(path))
                if not allowed:
                    return error("Nemaš ovlasti za ovu radnju.")
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; "
            "base-uri 'none'; form-action 'self'; object-src 'none'")
        return response
