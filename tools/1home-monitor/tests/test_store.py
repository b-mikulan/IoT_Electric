import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from cryptography.fernet import Fernet, InvalidToken

from store import Store

URL = "https://a403.example.com/mcp"


def result(status="ok", days_ago=0):
    t = (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()
    return {"started_at": t, "finished_at": t, "status": status, "online": 1, "total": 1,
            "knx": ["TP=connected"], "offline_devices": [], "error": None, "overview": {"x": 1}}


class StoreTest(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".sqlite")
        os.close(fd)
        self.key = Fernet.generate_key().decode()
        self.store = Store(self.path, self.key)
        self.id = self.store.add_connection("A403", URL, "tok-123")["id"]

    def tearDown(self):
        self.store.close()
        os.remove(self.path)

    def test_secret_not_plaintext(self):
        with open(self.path, "rb") as f:
            raw = f.read()
        self.assertNotIn(b"a403.example.com", raw)
        self.assertNotIn(b"tok-123", raw)
        self.assertEqual(self.store.get_secret(self.id), {"url": URL, "token": "tok-123"})

    def test_list_has_no_secret(self):
        for item in self.store.list_connections():
            self.assertFalse({"url", "token", "secret"} & set(item))

    def test_update_partial(self):
        self.assertTrue(self.store.update_connection(self.id, name="X"))
        self.assertEqual(self.store.get_secret(self.id), {"url": URL, "token": "tok-123"})
        self.store.update_connection(self.id, token="new")
        self.assertEqual(self.store.get_secret(self.id), {"url": URL, "token": "new"})
        self.assertEqual(self.store.list_connections()[0]["name"], "X")
        self.assertFalse(self.store.update_connection(999, name="Y"))

    def test_url_change_clears_old_server_history(self):
        self.store.record_check(self.id, result())
        self.store.update_connection(self.id, name="X")
        self.assertEqual(len(self.store.checks(self.id)), 1)  # a rename keeps history
        self.store.update_connection(self.id, url="https://other.example/mcp")
        self.assertEqual(self.store.checks(self.id), [])
        self.assertIsNone(self.store.list_connections()[0]["last"])

    def test_delete_cascades(self):
        self.store.record_check(self.id, result())
        self.assertTrue(self.store.delete_connection(self.id))
        self.assertEqual(self.store.checks(self.id), [])
        self.assertFalse(self.store.delete_connection(self.id))

    def test_record_after_delete(self):
        self.store.delete_connection(self.id)
        self.store.record_check(self.id, result())  # must not raise

    def test_ids_not_reused(self):
        self.store.delete_connection(self.id)
        new = self.store.add_connection("B", URL, None)["id"]
        self.assertNotEqual(new, self.id)
        self.store.record_check(self.id, result())
        self.assertEqual(self.store.checks(new), [])

    def test_recent_24_newest_first(self):
        for _ in range(29):
            self.store.record_check(self.id, result("ok"))
        self.store.record_check(self.id, result("offline"))
        item = self.store.list_connections()[0]
        self.assertEqual(len(item["recent"]), 24)
        self.assertEqual(item["recent"][0], "offline")
        self.assertEqual(item["last"]["status"], "offline")
        self.assertNotIn("overview", item["last"])

    def test_prune(self):
        self.store.record_check(self.id, result(days_ago=31))
        self.store.record_check(self.id, result(days_ago=1))
        self.assertEqual(self.store.prune(30), 1)
        self.assertEqual(len(self.store.checks(self.id)), 1)

    def test_last_overview(self):
        success = result(days_ago=7)
        self.store.record_check(self.id, success)
        for _ in range(101):
            self.store.record_check(self.id, {**result("offline"), "overview": None, "error": "E: x"})
        self.assertEqual(self.store.last_overview(self.id), ({"x": 1}, success["finished_at"]))

    def test_empty_check_supersedes_old_overview_even_after_an_outage(self):
        self.store.record_check(self.id, result())
        self.store.record_check(self.id, {**result("empty"), "online": 0, "total": 0, "overview": None})
        self.assertIsNone(self.store.last_overview(self.id))
        self.store.record_check(self.id, {**result("offline"), "overview": None, "error": "E: x"})
        self.assertIsNone(self.store.last_overview(self.id))
        recovered = result()
        self.store.record_check(self.id, recovered)
        self.assertEqual(self.store.last_overview(self.id), ({"x": 1}, recovered["finished_at"]))

    def test_wrong_key_fails(self):
        other = Store(self.path, Fernet.generate_key().decode())
        try:
            with self.assertRaises(InvalidToken):
                other.get_secret(self.id)
        finally:
            other.close()


if __name__ == "__main__":
    unittest.main()


class TagStoreTest(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".sqlite")
        os.close(fd)
        self.store = Store(self.path, Fernet.generate_key().decode())
        self.cid = self.store.add_connection("A403", URL, "tok")["id"]

    def tearDown(self):
        self.store.close()
        os.remove(self.path)

    def test_tags_crud(self):
        t = self.store.add_tag("naš router", "green")
        self.assertEqual(t, {"id": t["id"], "name": "naš router", "color": "green"})
        self.store.add_tag("ažuriran", "blue")
        self.assertEqual([x["name"] for x in self.store.list_tags()], ["ažuriran", "naš router"])
        self.assertTrue(self.store.update_tag(t["id"], name="router", color="red"))
        self.assertIn({"id": t["id"], "name": "router", "color": "red"}, self.store.list_tags())
        self.assertTrue(self.store.delete_tag(t["id"]))
        self.assertFalse(self.store.delete_tag(t["id"]))
        self.assertFalse(self.store.update_tag(9999, name="x"))

    def test_duplicate_name_casefold(self):
        self.store.add_tag("Čvor", "green")
        with self.assertRaises(ValueError):
            self.store.add_tag("čVOR", "blue")
        other = self.store.add_tag("drugi", "blue")
        with self.assertRaises(ValueError):
            self.store.update_tag(other["id"], name="ČVOR")
        self.assertTrue(self.store.update_tag(other["id"], name="Drugi"))  # own name, other case

    def test_tag_connection_and_list(self):
        a = self.store.add_tag("b-tag", "green")["id"]
        b = self.store.add_tag("a-tag", "blue")["id"]
        self.assertTrue(self.store.tag_connection(self.cid, a, True))
        self.assertTrue(self.store.tag_connection(self.cid, b, True))
        self.assertTrue(self.store.tag_connection(self.cid, b, True))  # twice is fine
        self.assertEqual(self.store.list_connections()[0]["tags"], [b, a])  # ordered by tag name
        self.assertTrue(self.store.tag_connection(self.cid, a, False))
        self.assertEqual(self.store.list_connections()[0]["tags"], [b])

    def test_tag_unknown(self):
        t = self.store.add_tag("x", "green")["id"]
        self.assertFalse(self.store.tag_connection(9999, t, True))
        self.assertFalse(self.store.tag_connection(self.cid, 9999, True))

    def test_delete_cascades(self):
        t = self.store.add_tag("x", "green")["id"]
        self.store.tag_connection(self.cid, t, True)
        self.store.delete_tag(t)
        self.assertEqual(self.store.list_connections()[0]["tags"], [])
        t2 = self.store.add_tag("y", "green")["id"]
        self.store.tag_connection(self.cid, t2, True)
        self.store.delete_connection(self.cid)
        n = self.store._db.execute("SELECT COUNT(*) FROM connection_tags").fetchone()[0]
        self.assertEqual(n, 0)


class LegacyColorTest(unittest.TestCase):
    def test_old_color_names_become_hex(self):
        fd, path = tempfile.mkstemp(suffix=".sqlite")
        os.close(fd)
        key = Fernet.generate_key().decode()
        try:
            s = Store(path, key)
            s._write("INSERT INTO tags (name, color) VALUES ('stari', 'purple')")
            s.close()
            s = Store(path, key)
            self.assertEqual(s.list_tags()[0]["color"], "#6b3fa0")
            s.close()
        finally:
            os.remove(path)
