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
        self.store.record_check(self.id, result())
        self.store.record_check(self.id, {**result("offline"), "overview": None, "error": "E: x"})
        self.assertEqual(self.store.last_overview(self.id), {"x": 1})

    def test_wrong_key_fails(self):
        other = Store(self.path, Fernet.generate_key().decode())
        try:
            with self.assertRaises(InvalidToken):
                other.get_secret(self.id)
        finally:
            other.close()


if __name__ == "__main__":
    unittest.main()
