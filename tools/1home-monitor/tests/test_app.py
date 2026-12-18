import os
import tempfile
import time
import unittest
from unittest import mock

from cryptography.fernet import Fernet
from starlette.testclient import TestClient

import app as app_module
from auth import password_hash
from checker import Checker
from store import Store

URL = "https://secret-host.example/mcp"
TOKEN = "tok-xyz"


async def fake_probe(server):
    if "secret-host" in server["url"]:
        return None, None, f"ConnectError: cannot reach {server['url']} with {server['token']}"
    return {"name": "x", "total": 2, "online": 2, "offline_count": 0, "offline_devices": [],
            "knx": ["TP=connected"]}, {"system": {"name": "x"}, "problems": []}, None


class AppTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = password_hash("test-admin-password")
        cls.viewer = password_hash("test-viewer-password")

    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".sqlite")
        os.close(fd)
        self.store = Store(self.path, Fernet.generate_key().decode())
        self.checker = Checker(self.store, probe=fake_probe)
        self.store.initialize_users(self.admin, self.viewer)
        self.client = TestClient(app_module.create_app(self.store, self.checker, ["testserver"]),
                                 base_url="https://testserver", headers={"Origin": "https://testserver"})
        self.client.__enter__()
        response = self.client.post("/api/login", json={"username": "admin", "password": "test-admin-password"})
        self.assertEqual(response.status_code, 200)

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.store.close()
        os.remove(self.path)

    def create(self, name="A403", url=URL, token=TOKEN):
        r = self.client.post("/api/connections", json={"name": name, "url": url, "token": token})
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["id"]

    def wait_idle(self, cid):
        for _ in range(100):
            if not self.client.get("/api/status").json()["running"] and self.store.checks(cid):
                return
            time.sleep(0.02)
        self.fail("check did not finish")

    def test_no_secret_in_any_response(self):
        cid = self.create()
        self.assertEqual(self.client.post(f"/api/connections/{cid}/check").status_code, 202)
        self.wait_idle(cid)
        bodies = [self.client.get(p).text for p in
                  ("/api/connections", f"/api/connections/{cid}/checks", "/api/status")]
        bodies.append(self.client.post("/api/connections", json={"name": "B", "url": URL, "token": TOKEN}).text)
        bodies.append(self.client.post("/api/connections", json={"name": "", "url": URL, "token": TOKEN}).text)
        for body in bodies:
            self.assertNotIn("secret-host", body)
            self.assertNotIn(TOKEN, body)
        self.assertIn("***", bodies[1])

    def test_create_validates(self):
        for payload in ({"url": URL}, {"name": "  ", "url": URL}, {"name": "A"},
                        {"name": "A", "url": "ftp://x"}, {"name": "x" * 101, "url": URL}):
            self.assertEqual(self.client.post("/api/connections", json=payload).status_code, 400, payload)
        self.assertEqual(self.client.post("/api/connections", content=b"not json").status_code, 400)

    def test_rejects_non_http_url(self):
        self.assertEqual(self.client.post("/api/connections",
                                          json={"name": "A", "url": "javascript:alert(1)"}).status_code, 400)
        cid = self.create()
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "javascript:alert(1)"})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.store.get_secret(cid)["url"], URL)

    def test_patch_empty_keeps_secret(self):
        cid = self.create()
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "", "token": ""})
        self.assertEqual(r.status_code, 204)
        self.assertEqual(self.store.get_secret(cid), {"url": URL, "token": TOKEN})
        self.assertEqual(self.client.patch(f"/api/connections/{cid}", json={"name": "Novi"}).status_code, 204)
        self.assertEqual(self.client.get("/api/connections").json()[0]["name"], "Novi")
        self.assertEqual(self.client.patch(f"/api/connections/{cid}", json={"name": ""}).status_code, 400)

    def test_network_flags_allow_unknown_and_keep_history(self):
        data = {"name": "Demo", "url": URL, "resident_internet": True, "our_router": False}
        cid = self.client.post("/api/connections", json=data).json()["id"]
        self.store.record_check(cid, {"started_at": "start", "finished_at": "end", "status": "ok"})
        path = f"/api/connections/{cid}"
        flat = self.client.get("/api/connections").json()[0]
        self.assertIs(flat["resident_internet"], True)
        self.assertIs(flat["our_router"], False)
        for invalid in [0, "false", 1, []]:
            self.assertEqual(self.client.patch(path, json={"our_router": invalid}).status_code, 400)
        self.assertEqual(self.client.patch(path, json={"resident_internet": None}).status_code, 204)
        current = self.client.get("/api/connections").json()[0]
        self.assertIsNone(current["resident_internet"])
        self.assertIs(current["our_router"], False)
        self.assertEqual(current["last"], flat["last"])

    def test_delete_then_404(self):
        cid = self.create()
        self.assertEqual(self.client.delete(f"/api/connections/{cid}").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/connections/{cid}").status_code, 404)
        self.assertEqual(self.client.patch(f"/api/connections/{cid}", json={"name": "x"}).status_code, 404)
        self.assertEqual(self.client.post(f"/api/connections/{cid}/check").status_code, 404)
        self.assertEqual(self.client.get(f"/api/connections/{cid}/checks").status_code, 404)

    def test_check_returns_202_and_records(self):
        cid = self.create(url="https://ok.example/mcp")
        r = self.client.post("/api/check")
        self.assertEqual((r.status_code, r.json()), (202, {"started": True}))
        self.wait_idle(cid)
        data = self.client.get(f"/api/connections/{cid}/checks").json()
        self.assertEqual(data["checks"][0]["status"], "ok")
        self.assertEqual(data["overview"], {"system": {"name": "x"}, "problems": []})
        self.assertEqual(data["overview_at"], data["checks"][0]["finished_at"])
        self.assertIsNotNone(self.client.get("/api/status").json()["last_full"])
        self.assertFalse(self.client.get("/api/connections").json()[0]["running"])

    def test_overview_time_belongs_to_the_snapshot_not_the_latest_attempt(self):
        cid = self.create()
        url = f"/api/connections/{cid}/checks"
        self.assertEqual(self.client.get(url).json(), {"checks": [], "overview": None, "overview_at": None})

        def record(day, status, overview=None):
            at = f"2026-01-{day:02d}T12:00:00+00:00"
            self.store.record_check(cid, {"started_at": at, "finished_at": at, "status": status, "overview": overview})
            return at

        snapshot = {"automations": {"lastDayErrors": 3}}
        first = record(1, "degraded", snapshot)
        record(2, "offline")
        data = self.client.get(url).json()
        self.assertEqual((data["overview"], data["overview_at"]), (snapshot, first))
        record(3, "empty")
        data = self.client.get(url).json()
        self.assertEqual((data["overview"], data["overview_at"]), (None, None))
        self.assertEqual(len(data["checks"]), 3)

    def test_bad_host_403(self):
        self.assertEqual(self.client.get("/api/status", headers={"Host": "evil.example"}).status_code, 403)

    def test_foreign_origin_403_on_post(self):
        evil = {"Origin": "http://evil.example"}
        self.assertEqual(self.client.post("/api/check", headers=evil).status_code, 403)
        self.assertEqual(self.client.get("/api/status", headers=evil).status_code, 200)
        self.assertEqual(self.client.post("/api/check", headers={"Origin": "https://testserver"}).status_code, 202)

    def tag(self, name="naš router", color="#2e7d46"):
        r = self.client.post("/api/tags", json={"name": name, "color": color})
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["id"]

    def test_tags_api_crud(self):
        tid = self.tag()
        self.assertEqual(self.client.get("/api/tags").json(), [{"id": tid, "name": "naš router", "color": "#2e7d46"}])
        self.assertEqual(self.client.patch(f"/api/tags/{tid}", json={"name": " router ", "color": "#C2362B"}).status_code, 204)
        self.assertEqual(self.client.get("/api/tags").json()[0], {"id": tid, "name": "router", "color": "#c2362b"})  # stored lowercase
        self.assertEqual(self.client.delete(f"/api/tags/{tid}").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/tags/{tid}").status_code, 404)
        self.assertEqual(self.client.patch(f"/api/tags/{tid}", json={"color": "#c2362b"}).status_code, 404)

    def test_tag_validation(self):
        ok = "#2e7d46"
        for body in ({"name": "", "color": ok}, {"name": "x" * 31, "color": ok}, {"name": 5, "color": ok}, {"color": ok},
                     {"name": "ok", "color": "green"}, {"name": "ok", "color": "#12345"},
                     {"name": "ok", "color": "#12345g"}, {"name": "ok", "color": "red;x"}, {"name": "ok"}):
            self.assertEqual(self.client.post("/api/tags", json=body).status_code, 400, body)
        tid = self.tag()
        self.assertEqual(self.client.patch(f"/api/tags/{tid}", json={"color": "url(x)"}).status_code, 400)

    def test_tag_duplicate_name_casefold(self):
        self.tag("Čvor")
        r = self.client.post("/api/tags", json={"name": "čVOR", "color": "#1c5d99"})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"], "Tag s tim nazivom već postoji.")

    def test_rename_to_existing_400(self):
        self.tag("a")
        b = self.tag("b")
        self.assertEqual(self.client.patch(f"/api/tags/{b}", json={"name": "A"}).status_code, 400)

    def test_connection_tag_put_delete(self):
        cid, tid = self.create(), self.tag()
        self.assertEqual(self.client.put(f"/api/connections/{cid}/tags/{tid}").status_code, 204)
        self.assertEqual(self.client.get("/api/connections").json()[0]["tags"], [tid])
        self.assertEqual(self.client.delete(f"/api/connections/{cid}/tags/{tid}").status_code, 204)
        self.assertEqual(self.client.get("/api/connections").json()[0]["tags"], [])

    def test_tag_unknown_404(self):
        cid, tid = self.create(), self.tag()
        self.assertEqual(self.client.put(f"/api/connections/999/tags/{tid}").status_code, 404)
        self.assertEqual(self.client.put(f"/api/connections/{cid}/tags/999").status_code, 404)

    def test_put_cross_origin_refused(self):
        cid, tid = self.create(), self.tag()
        r = self.client.put(f"/api/connections/{cid}/tags/{tid}", headers={"Origin": "http://evil.example"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.client.get("/api/connections").json()[0]["tags"], [])

    def test_url_change_starts_check(self):
        cid = self.create()
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "https://ok.example/mcp", "token": "t2"})
        self.assertEqual(r.status_code, 204)
        self.wait_idle(cid)
        self.assertEqual(self.store.checks(cid)[0]["status"], "ok")

    def test_same_url_and_key_keep_history(self):
        cid = self.create()
        self.store.record_check(cid, {"started_at": "2026-01-01T00:00:00+00:00",
                                      "finished_at": "2026-01-01T00:00:00+00:00", "status": "ok"})
        for body in ({"token": TOKEN}, {"url": URL}, {"url": URL, "token": TOKEN}):
            self.assertEqual(self.client.patch(f"/api/connections/{cid}", json=body).status_code, 204, body)
        time.sleep(0.1)
        self.assertEqual(len(self.store.checks(cid)), 1, "nothing changed: no history cleared, no new check")

    def test_rename_does_not_start_check(self):
        cid = self.create()
        self.client.patch(f"/api/connections/{cid}", json={"name": "B"})
        time.sleep(0.1)
        self.assertEqual(self.store.checks(cid), [])

    def test_url_change_requires_new_token(self):
        cid = self.create()
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "https://attacker.example/mcp", "token": ""})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.store.get_secret(cid), {"url": URL, "token": TOKEN})
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "https://new.example/mcp", "token": "t2"})
        self.assertEqual(r.status_code, 204)
        r = self.client.patch(f"/api/connections/{cid}", json={"url": "https://newer.example/mcp", "token": "t2"})
        self.assertEqual(r.status_code, 204, "a new URL with the same key typed again is accepted")
        self.assertEqual(self.store.get_secret(cid), {"url": "https://newer.example/mcp", "token": "t2"})
        nid = self.create(name="bez", token="")
        self.assertEqual(self.client.patch(f"/api/connections/{nid}", json={"url": "https://x.example/mcp"}).status_code, 204)

    def test_malformed_url_400(self):
        for bad in ("http://[x]/mcp", "http://h:99999/mcp", "http://h:abc/mcp"):
            self.assertEqual(self.client.post("/api/connections", json={"name": "A", "url": bad}).status_code, 400, bad)

    def test_client_logs_silenced(self):
        import logging
        import io
        from contextlib import redirect_stderr
        root, seen = logging.getLogger(), []
        catcher = logging.Handler()
        catcher.emit = lambda record: seen.append(record.getMessage())
        root.addHandler(catcher)
        try:
            app_module.quiet_client_logs()
            err = io.StringIO()
            with redirect_stderr(err):
                for name in ("mcp", "mcp.client.streamable_http", "httpx", "httpx2.client", "httpcore.http11"):
                    logging.getLogger(name).error("redirect to %s", URL)
        finally:
            root.removeHandler(catcher)
        self.assertEqual(seen, [])
        self.assertNotIn("secret-host", err.getvalue())

    def test_main_requires_key(self):
        with mock.patch.dict(os.environ, {}, clear=True), self.assertRaises(SystemExit) as e:
            app_module.main()
        self.assertEqual(e.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
