import asyncio
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cryptography.fernet import Fernet

import checker
from store import Store


def summary(online, total):
    return {"name": "x", "total": total, "online": online, "offline_count": total - online,
            "offline_devices": ["d"] * (total - online), "knx": ["TP=connected"]}


class CheckerTest(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".sqlite")
        os.close(fd)
        self.store = Store(self.path, Fernet.generate_key().decode())
        self.calls = []

    def tearDown(self):
        self.store.close()
        os.remove(self.path)

    def add(self, name, url=None):
        return self.store.add_connection(name, url or f"https://{name}.example/mcp", "tok")["id"]

    def test_records_ok_degraded_offline(self):
        ids = {n: self.add(n) for n in ("ok", "deg", "off")}

        async def probe(server):
            if "ok." in server["url"]:
                return summary(3, 3), {"a": 1}, None
            if "deg." in server["url"]:
                return summary(2, 3), {"a": 1}, None
            return None, None, "ConnectError: no"

        asyncio.run(checker.Checker(self.store, probe=probe).run())
        got = {c["name"]: c["last"]["status"] for c in self.store.list_connections()}
        self.assertEqual(got, {"ok": "ok", "deg": "degraded", "off": "offline"})
        deg = self.store.checks(ids["deg"])[0]
        self.assertEqual((deg["online"], deg["total"], deg["offline_devices"]), (2, 3, ["d"]))

    def test_flat_without_devices_is_empty_not_offline(self):
        cid = self.add("prazan")

        async def no_devices(server):
            raise RuntimeError('validating tool output: validating root: validating /properties/devices: '
                               'validating /properties/devices/properties/byType: type: <invalid reflect.Value> '
                               'has type "null", want "array"')
        with mock.patch.object(checker.status, "fetch_overview", no_devices):
            asyncio.run(checker.Checker(self.store).run([cid]))
        last = self.store.checks(cid)[0]
        self.assertEqual(last["status"], "empty")
        self.assertEqual((last["online"], last["total"]), (0, 0))
        self.assertIsNone(last["error"])

    def test_error_and_overview_masked(self):
        cid = self.add("a403", "https://a403.example.com/mcp")

        async def probe(server):
            return None, {"system": {"name": "at https://a403.example.com/mcp"}}, "ConnectError: a403.example.com down"

        asyncio.run(checker.Checker(self.store, probe=probe).run([cid]))
        last = self.store.checks(cid)[0]
        self.assertNotIn("a403.example.com", last["error"])
        self.assertNotIn("a403.example.com", repr(self.store.last_overview(cid)))

    def test_skips_running(self):
        cid = self.add("a")

        async def probe(server):
            self.calls.append(server)
            await asyncio.sleep(0.05)
            return summary(1, 1), {}, None

        async def scenario():
            c = checker.Checker(self.store, probe=probe)
            first = asyncio.create_task(c.run([cid]))
            await asyncio.sleep(0.01)
            await c.run([cid])
            await first

        asyncio.run(scenario())
        self.assertEqual(len(self.calls), 1)

    def test_concurrency_limit(self):
        for i in range(5):
            self.add(f"c{i}")
        state = {"now": 0, "max": 0}

        async def probe(server):
            state["now"] += 1
            state["max"] = max(state["max"], state["now"])
            await asyncio.sleep(0.02)
            state["now"] -= 1
            return summary(1, 1), {}, None

        asyncio.run(checker.Checker(self.store, concurrency=2, probe=probe).run())
        self.assertEqual(state["max"], 2)

    def test_concurrency_limit_shared_between_runs(self):
        ids = [self.add(f"c{i}") for i in range(3)]
        state = {"now": 0, "max": 0}

        async def probe(server):
            state["now"] += 1
            state["max"] = max(state["max"], state["now"])
            await asyncio.sleep(0.02)
            state["now"] -= 1
            return summary(1, 1), {}, None

        async def scenario():
            c = checker.Checker(self.store, concurrency=1, probe=probe)
            await asyncio.gather(*(c.run([i]) for i in ids))
        asyncio.run(scenario())
        self.assertEqual(state["max"], 1)

    def test_concurrency_must_be_positive(self):
        with self.assertRaises(ValueError):
            checker.Checker(self.store, concurrency=0)

    def test_result_dropped_when_url_changed_mid_check(self):
        cid = self.add("a")

        async def probe(server):
            if server["token"] != "new":
                self.store.update_connection(cid, url="https://new.example/mcp", token="new")
                return summary(1, 1), {}, None
            return summary(2, 2), {}, None
        asyncio.run(checker.Checker(self.store, probe=probe).run([cid]))
        self.assertEqual([c["total"] for c in self.store.checks(cid)], [2])  # only the new server's result

    def test_url_changed_mid_check_rechecks_new_server(self):
        cid = self.add("a")
        seen = []

        async def probe(server):
            seen.append(server["url"])
            if len(seen) == 1:
                self.store.update_connection(cid, url="https://new.example/mcp")
                return summary(1, 1), {"old": True}, None
            return None, None, "ConnectError: down"
        asyncio.run(checker.Checker(self.store, probe=probe).run([cid]))
        self.assertEqual(seen[-1], "https://new.example/mcp")
        self.assertEqual([c["status"] for c in self.store.checks(cid)], ["offline"])
        self.assertIsNone(self.store.last_overview(cid))

    def test_result_kept_when_only_name_changed_mid_check(self):
        cid = self.add("a")

        async def probe(server):
            self.store.update_connection(cid, name="b")
            return summary(1, 1), {}, None
        asyncio.run(checker.Checker(self.store, probe=probe).run([cid]))
        self.assertEqual(len(self.store.checks(cid)), 1)

    def test_full_run_waits_for_checks_already_running(self):
        cid = self.add("a")

        async def probe(server):
            await asyncio.sleep(0.05)
            return summary(1, 1), {}, None

        async def scenario():
            c = checker.Checker(self.store, probe=probe)
            single = asyncio.create_task(c.run([cid]))
            await asyncio.sleep(0.01)
            await c.run()  # everything is already running: nothing new to start
            self.assertIsNotNone(c.last_full)
            self.assertEqual(len(self.store.checks(cid)), 1)  # last_full only after the result exists
            await single
        asyncio.run(scenario())

    def test_full_run_sets_last_full_and_prunes(self):
        cid = self.add("a")
        self.store.record_check(cid, {"started_at": "2000-01-01T00:00:00+00:00",
                                      "finished_at": "2000-01-01T00:00:00+00:00", "status": "ok"})

        async def probe(server):
            return summary(1, 1), {}, None

        c = checker.Checker(self.store, probe=probe)
        asyncio.run(c.run([cid]))
        self.assertIsNone(c.last_full)  # a partial run is not a full check
        self.assertEqual(len(self.store.checks(cid)), 1, "single checks prune too, also with the hourly loop off")
        asyncio.run(c.run())
        self.assertIsNotNone(c.last_full)
        self.assertEqual(len(self.store.checks(cid)), 2)

    def test_zero_devices_answer_is_empty(self):
        cid = self.add("a")

        async def probe(server):
            return summary(0, 0), {"devices": {"total": 0}}, None
        asyncio.run(checker.Checker(self.store, probe=probe).run([cid]))
        self.assertEqual(self.store.checks(cid)[0]["status"], "empty")

    def test_answer_without_device_count_is_not_ok(self):
        cid = self.add("a")

        async def incomplete(server):
            return {}
        with mock.patch.object(checker.status, "fetch_overview", incomplete):
            asyncio.run(checker.Checker(self.store).run([cid]))
        last = self.store.checks(cid)[0]
        self.assertEqual(last["status"], "offline")
        self.assertIn("stanja uređaja", last["error"])

    def test_unexpected_error_recorded_offline(self):
        good, bad = self.add("good"), self.add("bad")

        async def probe(server):
            if "bad." in server["url"]:
                raise RuntimeError(f"boom {server['url']}")
            return summary(1, 1), {}, None

        c = checker.Checker(self.store, probe=probe)
        asyncio.run(c.run())
        last = self.store.checks(bad)[0]
        self.assertEqual(last["status"], "offline")
        self.assertNotIn("bad.example", last["error"])
        self.assertEqual(self.store.checks(good)[0]["status"], "ok")
        self.assertEqual(c.running, set())

    def test_wrong_key_recorded_offline(self):
        cid = self.add("a")
        other = Store(self.path, Fernet.generate_key().decode())

        async def probe(server):
            raise AssertionError("must not be called")

        try:
            asyncio.run(checker.Checker(other, probe=probe).run())
            last = other.checks(cid)[0]
        finally:
            other.close()
        self.assertEqual(last["status"], "offline")
        self.assertIn("MONITOR_SECRET_KEY", last["error"])

    def test_loop_survives_failed_run(self):
        c = checker.Checker(self.store, probe=None)
        calls = []

        async def failing_run(ids=None):
            calls.append(1)
            if len(calls) == 1:
                raise RuntimeError("db down")
            raise asyncio.CancelledError

        c.run = failing_run
        with self.assertRaises(asyncio.CancelledError):
            asyncio.run(c.loop(0.01))
        self.assertEqual(len(calls), 2)

    def test_loop_off_when_zero(self):
        c = checker.Checker(self.store, probe=None)
        asyncio.run(c.loop(0))
        self.assertIsNone(c.next_full)

    def test_only_system_overview(self):
        src = (Path(__file__).parent.parent / "status.py").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"call_tool\(([^,)]+)", src), ["TOOL"])
        import status
        self.assertEqual(status.TOOL, "system_overview")


if __name__ == "__main__":
    unittest.main()
