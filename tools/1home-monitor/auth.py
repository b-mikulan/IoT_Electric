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
TEMPORARY_SECONDS = 24 * 3600
ADMIN_NAME = re.compile(r"[a-z0-9][a-z0-9_.-]{2,31}")
RESERVED = {"admin", "pregled", "status"}
PUBLIC = {"/login", "/static/login.js", "/static/theme.js", "/static/style.css",
          "/api/session", "/api/login", "/api/setup"}
READ = re.compile(r"/api/(status|connections|tags|connections/[0-9]+/checks)")
CHECK = re.compile(r"/api/(check|connections/[0-9]+/check)")


def password_hash(password: str, salt: bytes | None = None) -> tuple[bytes, bytes]:
    salt = salt or secrets.token_bytes(16)
    return salt, hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=3, maxmem=64 << 20)


async def matches(account, password):
    salt = account["salt"] if account else secrets.token_bytes(16)
    _, digest = await asyncio.to_thread(password_hash, password, salt)
    return account is not None and hmac.compare_digest(account["password_hash"], digest)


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
            until = user.get("temporary_until")
            if expires <= time.monotonic() or (until is not None and until <= time.time()):
                self.sessions.pop(token)
            elif origin == request.state.origin:
                return user
        return None

    async def session(self, request):
        return JSONResponse({"user": request.state.user, "configured": self.store.has_users(),
                             "local": local(request)})

    def revoke(self, name):
        self.sessions = {k: v for k, v in self.sessions.items() if v[2]["username"] != name}

    async def admins(self, request):
        if request.state.user["username"] != "admin":
            return error("Samo glavni admin može upravljati administratorima.")
        if request.method in ("GET", "HEAD"):
            return JSONResponse(self.store.additional_admins())
        data = await credentials(request)
        name = data.get("username", "").strip().lower()
        if not ADMIN_NAME.fullmatch(name) or name in RESERVED:
            return error("Odaberi drugo korisničko ime od 3 do 32 znaka.", 400)
        if limited := self.rate_limit(request):
            return limited
        async with self.lock:
            if not self.current(request):
                return error("Prijavi se ponovno.", 401)
            if not await matches(self.store.user("admin"), data.get("current", "")):
                return error("Pogrešna lozinka glavnog administratora.")
            if request.method == "DELETE":
                if not self.store.remove_admin(name):
                    return error("Administrator ne postoji.", 404)
                self.revoke(name)
                return Response(status_code=204)
            temporary = secrets.token_urlsafe(18)
            hashed = await asyncio.to_thread(password_hash, temporary)
            until = int(time.time()) + TEMPORARY_SECONDS
            if request.method == "POST":
                if not self.store.create_admin(name, hashed, until):
                    return error("Korisničko ime već postoji.", 409)
            elif not self.store.set_admin_password(name, hashed, until):
                return error("Administrator ne postoji.", 404)
            self.revoke(name)
            return JSONResponse({"username": name, "temporary_password": temporary, "temporary_until": until})

    async def change_password(self, request):
        data = await credentials(request)
        password = data.get("password", "")
        if len(password.strip()) < 15:
            return error("Odaberi lozinku od najmanje 15 znakova.", 400)
        if limited := self.rate_limit(request):
            return limited
        async with self.lock:
            # A reset or another first login may have invalidated this session while waiting.
            user = self.current(request)
            if not user:
                return error("Prijavi se ponovno.", 401)
            name = user["username"]
            account = self.store.user(name)
            if not user.get("must_change_password") and not await matches(account, data.get("current", "")):
                return error("Pogrešna trenutna lozinka.")
            if await matches(account, password):
                return error("Nova lozinka mora biti drugačija od trenutne.", 400)
            for shared in ("pregled", "status"):
                other = self.store.user(shared)
                if other and await matches(other, password):
                    return error("Odaberi lozinku različitu od lozinki za pregled i status.", 400)
            hashed = await asyncio.to_thread(password_hash, password)
            if not self.current(request) or not self.store.set_admin_password(name, hashed):
                return error("Prijavi se ponovno.", 401)
            self.revoke(name)
            return self.issue_session(request, name, "admin")

    async def status_account(self, request):
        """Only the admin may enable, rotate or disable the shared status login."""
        if request.method in ("GET", "HEAD"):
            return JSONResponse({"enabled": self.store.user("status") is not None})
        password = (await credentials(request)).get("password", "") if request.method == "PUT" else None
        if password is not None and len(password.strip()) < 15:
            return error("Odaberi lozinku od najmanje 15 znakova.", 400)
        if password is not None and (limited := self.rate_limit(request)):
            return limited
        async with self.lock:
            if not self.current(request):
                return error("Prijavi se ponovno.", 401)
            new_hash = None
            if password is not None:
                for name in ["admin", "pregled", *(a["username"] for a in self.store.additional_admins())]:
                    if await matches(self.store.user(name), password):
                        return error("Upotrijebi drugu lozinku za vanjski pristup.", 400)
                new_hash = await asyncio.to_thread(password_hash, password)
            self.store.set_status_account(new_hash)
            self.revoke("status")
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

    def rate_limit(self, request):
        ip = request.client.host if request.client else ""
        now = time.monotonic()
        while self.attempts and self.attempts[0][0] <= now - 60:
            self.attempts.popleft()
        key = (ip, request.scope["path"])
        if len(self.attempts) >= 60 or sum(source == key for _, source in self.attempts) >= 8:
            return error("Previše pokušaja. Pokušaj ponovno za minutu.", 429)
        self.attempts.append((now, key))

    async def login(self, request):
        data = await credentials(request)
        name = data.get("username", "").strip().lower()
        if limited := self.rate_limit(request):
            return limited
        async with self.lock:
            account = self.store.user(name)
            if not await matches(account, data.get("password", "")):
                return error("Pogrešno korisničko ime ili lozinka.", 401)
            until = account["temporary_until"]
            if until is not None and until <= time.time():
                return error("Privremena lozinka je istekla. Zatraži novu od administratora.", 401)
            return self.issue_session(request, name, account["role"], until)

    def issue_session(self, request, name, role, until=None):
        self.sessions.pop(request.cookies.get(cookie(request)), None)
        now = time.monotonic()
        self.sessions = {k: v for k, v in self.sessions.items() if v[0] > now}
        if len(self.sessions) >= 256:
            self.sessions.pop(next(iter(self.sessions)))
        user = {"username": name, "role": role}
        lifetime = SESSION_SECONDS
        if until is not None:
            user.update(must_change_password=True, temporary_until=until)
            lifetime = 600
        token = secrets.token_urlsafe(32)
        self.sessions[token] = (now + lifetime, request.state.origin, user)
        response = JSONResponse(user)
        response.set_cookie(cookie(request), token, max_age=lifetime, httponly=True,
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
            if user.get("must_change_password"):
                if path == "/" and read:
                    return RedirectResponse("/login", status_code=303)
                if request.method != "POST" or path not in ("/api/password", "/api/logout"):
                    return error("Prije nastavka postavi svoju lozinku.")
            elif user["role"] != "admin":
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
