"""Offline checks of the status summary; no 1Home server or API key required."""

import asyncio
import contextlib
import importlib.util
import io
import json
import logging
import tempfile
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("status", Path(__file__).parent.parent / "status.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

# Shape of a real system_overview answer (B503, two offline occupancy sensors).
OVERVIEW = {
    "system": {"name": "B503"},
    "devices": {"total": 39, "byStatus": {"offline": 2, "online": 37}},
    "knx": {"gateways": [{"name": "TP", "state": "connected"}]},
    "problems": [
        {"area": "devices", "message": "device is offline (knx)", "name": "18a Move 1"},
        {"area": "devices", "message": "device is offline (knx)", "name": "18b Move 1"},
        {"area": "automations", "message": "script failed", "name": "Living room"},
    ],
}

# Real answer of a server with no devices (A407); it names byIntegration or byType, whichever it checks first.
NULL_LIST = ('validating tool output: validating root: validating /properties/devices: validating '
             '/properties/devices/properties/{}: type: <invalid reflect.Value> has type "null", want "array"')


class SummarizeTest(unittest.TestCase):
    def test_counts_and_offline_devices(self):
        s = tool.summarize(OVERVIEW)
        self.assertEqual((s["name"], s["total"], s["online"], s["offline_count"]), ("B503", 39, 37, 2))
        self.assertEqual(s["offline_devices"], ["18a Move 1", "18b Move 1"])
        self.assertEqual(s["knx"], ["TP=connected"])

    def test_empty_overview(self):
        s = tool.summarize({})
        # no device count is not the same as zero devices
        self.assertEqual((s["total"], s["offline_count"], s["offline_devices"]), (None, 0, []))

    def test_ok_needs_every_device_online(self):
        def offline(total, by_status, problems=()):
            return tool.summarize({"devices": {"total": total, "byStatus": by_status}, "problems": list(problems)})["offline_count"]
        problem = {"area": "devices", "message": "device is offline (knx)", "name": "Move"}
        self.assertEqual(offline(39, {"online": 39}), 0)  # a healthy server leaves "offline" out
        self.assertEqual(offline(3, {"offline": 3}), 3)
        self.assertEqual(offline(3, {"online": 2}), 1)
        self.assertEqual(offline(3, {"online": 2}, [problem]), 1)
        self.assertEqual(offline(3, {"online": 3}, [problem]), 1)


class ProbeTest(unittest.TestCase):
    def setUp(self):
        self.real = tool.fetch_overview

    def tearDown(self):
        tool.fetch_overview = self.real

    def test_probe_error_is_offline(self):
        async def boom(server):
            raise ExceptionGroup("g", [OSError("boom")])
        tool.fetch_overview = boom
        self.assertEqual(asyncio.run(tool.probe({"url": "u"})), (None, None, "OSError: boom"))

    def test_probe_ok(self):
        async def ok(server):
            return OVERVIEW
        tool.fetch_overview = ok
        self.assertEqual(asyncio.run(tool.probe({"url": "u"})), (tool.summarize(OVERVIEW), OVERVIEW, None))

    def test_answer_without_device_count_is_an_error(self):
        for answer in ({}, {"devices": {"total": 3}}, {"devices": {"total": 3, "byStatus": {}}},
                       {"devices": {"total": 3, "byStatus": {"online": 4}}},
                       {"devices": {"total": 3, "byStatus": {"online": 2, "offline": 2}}},
                       {"devices": {"total": 0, "byStatus": {"online": 1}}}):
            async def incomplete(server):
                return answer
            tool.fetch_overview = incomplete
            summary, overview, err = asyncio.run(tool.probe({"url": "u"}))
            with self.subTest(answer):
                self.assertEqual((summary, overview), (None, None))
                self.assertEqual(err, tool.INCOMPLETE)

    def test_null_device_lists_mean_no_devices(self):
        for field, empty in (("byIntegration", True), ("byType", True), ("byStatus", False)):
            async def fetch(server):
                raise RuntimeError(NULL_LIST.format(field))
            tool.fetch_overview = fetch
            summary, overview, err = asyncio.run(tool.probe({"url": "u"}))
            with self.subTest(field):
                self.assertIsNone(overview)
                self.assertEqual(err is None, empty)
                self.assertEqual(summary and summary["total"], 0 if empty else None)

    def test_cli_flat_without_devices_is_online(self):
        async def null_list(server):
            raise RuntimeError(NULL_LIST.format("byType"))

        async def zero(server):
            return {"system": {"name": "Novi"}, "devices": {"total": 0}}
        for fetch in (null_list, zero):
            code, text = self.run_cli([{"name": "A407", "url": "https://a.example/mcp"}], fetch)
            self.assertEqual(code, 0)
            self.assertEqual(text.strip(), "[ONLINE ] A407 - BEZ UREĐAJA: server radi, ali u njemu još nema uređaja")

    def run_cli(self, servers, fetch):
        tool.fetch_overview = fetch
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "servers.json"
            path.write_text(json.dumps(servers), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                code = asyncio.run(tool.main(str(path)))
        return code, out.getvalue()

    def test_cli_output_has_no_url_or_key(self):
        async def leak(server):
            logging.getLogger("mcp.client.streamable_http").error("redirect to %s", server["url"])
            raise OSError(f'refused {server["url"]} with {server["token"]}')
        code, text = self.run_cli([
            {"url": "https://secret-host.example/mcp", "token": "tok-secret"},
            {"name": "A401", "url": "https://other.example/mcp", "token": "tok-2"},
            {"name": "third.example", "url": "https://third.example/mcp", "token": "tok-3"}], leak)
        self.assertEqual(code, 1)
        for secret in ("secret-host", "tok-secret", "other.example", "tok-2", "third.example", "tok-3"):
            self.assertNotIn(secret, text)
        for label in ("server 1", "A401", "server 3"):
            self.assertIn(label, text)

    def test_cli_masks_values_not_the_summary_structure(self):
        async def ok(server):
            return {**OVERVIEW, "system": {"name": "at knx"}}
        code, text = self.run_cli([{"name": "A", "url": "https://knx/mcp", "token": "t-1"}], ok)
        self.assertEqual(code, 1)  # two devices are offline
        self.assertIn("at *** (A) - DEGRADED - devices 37/39 online, KNX TP=connected", text)
        self.assertIn("offline: 18b Move 1", text)

    def test_cli_incomplete_answer_fails(self):
        async def incomplete(server):
            return {}
        code, text = self.run_cli([{"name": "A", "url": "https://a.example/mcp"}], incomplete)
        self.assertEqual(code, 1)
        self.assertIn("[OFFLINE] A: Nepotpun", text)

    def test_cli_bad_entry_does_not_stop_the_others(self):
        async def ok(server):
            return {"system": {"name": "Good"}, "devices": {"total": 1, "byStatus": {"online": 1}}}
        code, text = self.run_cli([
            {"name": "B", "url": "https://a.example/mcp"},
            {"name": "https://[bad-host/mcp", "url": "https://[bad-host/mcp", "token": "tok-bad"},
            {"name": "no url"}], ok)
        self.assertEqual(code, 1)
        self.assertIn("Good (B) - OK - devices 1/1", text)
        self.assertIn("[OFFLINE] server 2:", text)
        self.assertIn("[OFFLINE] server 3:", text)
        self.assertNotIn("bad-host", text)
        self.assertNotIn("tok-bad", text)


if __name__ == "__main__":
    unittest.main()
