import os
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from starlette.testclient import TestClient

from app import create_app
from auth import SESSION_SECONDS, password_hash
from checker import Checker
from store import Store

LOCAL = "http://localhost:3010"
PUBLIC = "https://192.0.2.1:8443"
PASSWORDS = {"admin": "a-test-admin-password", "pregled": "a-test-view-password"}
EXTERNAL = {"username": "status", "password": "test-external-status"}


async def fake_probe(server):
    return {"online": 1, "total": 1, "offline_count": 0, "offline_devices": [], "knx": []}, {}, None


class LoginTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hashes = [password_hash(p) for p in PASSWORDS.values()]

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = os.path.join(folder.name, "test.sqlite")
        self.key = Fernet.generate_key().decode()
        self.store = Store(self.db, self.key)
        self.addCleanup(self.store.close)
        self.app = create_app(self.store, Checker(self.store, probe=fake_probe),
                              ["localhost:3010", "192.0.2.1:8443"])
        self.client = TestClient(self.app, base_url=PUBLIC, headers={"Origin": PUBLIC})
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def login(self, name):
        return self.client.post("/api/login", json={"username": name, "password": PASSWORDS[name]})

    def test_setup_only_local_once_and_survives_restart(self):
        self.assertFalse(self.client.get("/api/session").json()["local"])
        self.assertEqual(self.client.post("/api/setup", json=PASSWORDS).status_code, 403)
        local = TestClient(self.app, base_url=LOCAL, headers={"Origin": LOCAL})
        self.assertTrue(local.get("/api/session").json()["local"])
        self.assertEqual(local.post("/api/setup", json={"admin": "short"}).status_code, 400)
        self.assertEqual(local.post("/api/setup", json=PASSWORDS).status_code, 204)
        self.assertEqual(local.post("/api/setup", json=PASSWORDS).status_code, 403)
        self.assertEqual(self.login("admin").status_code, 200)
        reopened = Store(self.db, self.key)
        self.addCleanup(reopened.close)
        self.assertTrue(reopened.has_users())
        self.assertEqual(reopened.user("pregled")["role"], "viewer")
        with open(self.db, "rb") as f:
            raw = f.read()
        for password in PASSWORDS.values():
            self.assertNotIn(password.encode(), raw)

    def test_anonymous(self):
        self.assertEqual(self.client.get("/", follow_redirects=False).headers["location"], "/login")
        self.assertEqual(self.client.get("/login").status_code, 200)
        for path in ["/api/status", "/api/tags", "/api/connections", "/api/connections/1/checks",
                     "/static/index.html", "/static/app.js"]:
            self.assertEqual(self.client.get(path).status_code, 401, path)
        self.assertEqual(self.client.post("/api/check").status_code, 401)
        self.assertEqual(self.client.get("http://192.0.2.1:8443/login").status_code, 403)

    def test_viewer_can_check_but_not_edit(self):
        self.store.initialize_users(*self.hashes)
        cid = self.store.add_connection("Demo", "https://example.invalid", None)["id"]
        self.assertEqual(self.login("pregled").json()["role"], "viewer")
        base = f"/api/connections/{cid}"
        for path in ("/api/check", base + "/check"):
            self.assertEqual(self.client.post(path).status_code, 202)
        for path in ("/", "/api/connections", "/api/status", "/api/tags", base + "/checks"):
            self.assertEqual(self.client.get(path).status_code, 200, path)
        for method, path in [("POST", "/api/connections"), ("DELETE", base), ("PATCH", base),
                             ("PUT", base + "/tags/1"), ("DELETE", base + "/tags/1"),
                             ("POST", "/api/tags"), ("PATCH", "/api/tags/1"), ("DELETE", "/api/tags/1")]:
            self.assertEqual(self.client.request(method, path, json={}).status_code, 403, path)
        self.assertEqual(self.store.connection_ids(), [cid])

    def test_cookie_and_logout(self):
        self.store.initialize_users(*self.hashes)
        response = self.login("admin")
        for value in ("__Host-onehome=", "HttpOnly", "Secure", "SameSite=strict"):
            self.assertIn(value, response.headers["set-cookie"])
        cookie = response.headers["set-cookie"].split(";")[0]
        self.assertEqual(self.client.post("/api/logout").status_code, 204)
        self.assertEqual(self.client.get("/api/status", headers={"cookie": cookie}).status_code, 401)

    def test_external_only_sees_availability_and_xls_tags(self):
        self.store.initialize_users(*self.hashes)
        self.store.set_status_account(password_hash(EXTERNAL["password"]))
        cid = self.store.add_connection("Demo", "https://example.invalid", "secret",
                                        resident_internet=False, our_router=True)["id"]
        shared = self.store.add_tag("DONE", "#ffaabb")
        for tag in [shared, self.store.add_tag("done - internal", "#fedcba")]:
            self.store.tag_connection(cid, tag["id"], True)
        self.assertEqual(self.client.post("/api/login", json=EXTERNAL).json()["role"], "limited")
        flat = {"id": cid, "name": "Demo", "resident_internet": False, "our_router": True,
                "tags": [shared["id"]], "running": False, "online": None}
        self.assertEqual(self.client.get("/api/availability").json(), {"connections": [flat], "tags": [shared]})
        for state, online in [("offline", False), ("ok", True), ("empty", True), ("degraded", True)]:
            self.store.record_check(cid, {"started_at": "start", "finished_at": "end", "status": state,
                                          "offline_devices": ["RTC"], "error": "diagnostics", "knx": ["TP"],
                                          "overview": {"system": {"version": "private"}}})
            flat["online"] = online
            self.assertEqual(self.client.get("/api/availability").json(), {"connections": [flat], "tags": [shared]})
        self.store.update_tag(shared["id"], name="internal")
        snapshot = self.client.get("/api/availability").json()
        self.assertEqual(snapshot["tags"], [])
        self.assertEqual(snapshot["connections"][0]["tags"], [])

    def test_external_cannot_request_details_or_write(self):
        self.store.initialize_users(*self.hashes)
        self.store.set_status_account(password_hash(EXTERNAL["password"]))
        cid = self.store.add_connection("Demo", "https://example.invalid", None)["id"]
        self.assertEqual(self.client.post("/api/login", json=EXTERNAL).status_code, 200)
        base = f"/api/connections/{cid}"
        for path in ["/api/status", "/api/connections", "/api/tags", base + "/checks", "/api/status-account"]:
            for method in ("GET", "HEAD"):
                self.assertEqual(self.client.request(method, path).status_code, 403, path)
        for method, path in [("PATCH", base), ("DELETE", base), ("POST", "/api/connections"),
                             ("PUT", base + "/tags/1"), ("DELETE", base + "/tags/1"), ("POST", "/api/tags"),
                             ("PATCH", "/api/tags/1"), ("DELETE", "/api/tags/1"), ("PUT", "/api/status-account"),
                             ("DELETE", "/api/status-account"), ("POST", "/api/setup")]:
            self.assertEqual(self.client.request(method, path, json=EXTERNAL).status_code, 403, path)
        for path in [base + "/check", "/api/check"]:
            self.assertEqual(self.client.post(path).status_code, 202)
        self.assertEqual(self.client.post("/api/logout").status_code, 204)
        self.assertEqual(self.client.get("/api/availability").status_code, 401)

    def test_admin_enables_rotates_and_revokes_external_access(self):
        self.store.initialize_users(*self.hashes)
        path = "/api/status-account"
        self.assertEqual(self.client.post("/api/login", json=EXTERNAL).status_code, 401)
        self.login("pregled")
        for verb in ["GET", "PUT", "DELETE"]:
            self.assertEqual(self.client.request(verb, path, json=EXTERNAL).status_code, 403)
        self.login("admin")
        self.assertFalse(self.client.get(path).json()["enabled"])
        for password in ["short", *PASSWORDS.values()]:
            self.assertEqual(self.client.put(path, json={"password": password}).status_code, 400)
        self.assertEqual(self.client.put(path, json=EXTERNAL).status_code, 204)
        self.assertTrue(self.client.get(path).json()["enabled"])
        with TestClient(self.app, base_url=PUBLIC, headers={"Origin": PUBLIC}) as guest:
            self.assertEqual(guest.post("/api/login", json=EXTERNAL).status_code, 200)
            changed = dict(EXTERNAL, password="another-test-status-password")
            self.assertEqual(self.client.put(path, json=changed).status_code, 204)
            self.assertEqual(guest.get("/api/availability").status_code, 401)
            self.assertEqual(guest.post("/api/login", json=EXTERNAL).status_code, 401)
            self.assertEqual(guest.post("/api/login", json=changed).status_code, 200)
            self.assertEqual(self.client.delete(path).status_code, 204)
            self.assertEqual(guest.get("/api/availability").status_code, 401)
            self.assertEqual(guest.post("/api/login", json=changed).status_code, 401)
        self.assertFalse(self.client.get(path).json()["enabled"])

    def test_upgrade_preserves_existing_accounts_data_and_permissions(self):
        old_path = self.db + ".old"
        db = sqlite3.connect(old_path)
        db.executescript("""
            CREATE TABLE monitor_users (username TEXT PRIMARY KEY, role TEXT NOT NULL
                CHECK(role IN ('admin', 'viewer')), salt BLOB NOT NULL, password_hash BLOB NOT NULL);
            CREATE TABLE connections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                secret BLOB NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
            INSERT INTO connections VALUES (1, 'Demo', X'01', 'start', 'end');
        """)
        db.executemany("INSERT INTO monitor_users VALUES (?, ?, ?, ?)",
                       [("admin", "admin", *self.hashes[0]), ("pregled", "viewer", *self.hashes[1])])
        db.commit()
        db.close()
        upgraded = Store(old_path, self.key)
        self.addCleanup(upgraded.close)
        self.assertIsNone(upgraded.user("status"))
        self.assertIsNone(upgraded.availability()["connections"][0]["our_router"])
        upgraded.set_status_account(password_hash(EXTERNAL["password"]))
        reopened = Store(old_path, self.key)
        self.addCleanup(reopened.close)
        for index, name in enumerate(PASSWORDS):
            user = reopened.user(name)
            self.assertEqual((user["salt"], user["password_hash"]), self.hashes[index])
        self.assertEqual(reopened.user("status")["role"], "limited")
        self.assertEqual(reopened.connection_ids(), [1])

    def test_session_expires(self):
        self.store.initialize_users(*self.hashes)
        self.login("pregled")
        import time
        with patch("auth.time.monotonic", return_value=time.monotonic() + SESSION_SECONDS + 1):
            self.assertEqual(self.client.get("/api/status").status_code, 401)

    def test_login_rate_limit_and_origin(self):
        self.store.initialize_users(*self.hashes)
        for origin in ("https://example.invalid", "http://192.0.2.1:8443", LOCAL, "null"):
            self.assertEqual(self.client.post("/api/login", headers={"Origin": origin}).status_code, 403)
        del self.client.headers["origin"]
        self.assertEqual(self.client.post("/api/login").status_code, 403)
        self.client.headers["origin"] = PUBLIC
        with patch("auth.password_hash", return_value=(b"salt", b"wrong")):
            for _ in range(8):
                self.assertEqual(self.login("admin").status_code, 401)
            self.assertEqual(self.login("admin").status_code, 429)


if __name__ == "__main__":
    unittest.main()
