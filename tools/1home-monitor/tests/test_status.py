"""Offline checks of the status summary; no 1Home server or API key required."""

import asyncio
import importlib.util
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


class SummarizeTest(unittest.TestCase):
    def test_counts_and_offline_devices(self):
        s = tool.summarize(OVERVIEW)
        self.assertEqual((s["name"], s["total"], s["online"], s["offline_count"]), ("B503", 39, 37, 2))
        self.assertEqual(s["offline_devices"], ["18a Move 1", "18b Move 1"])
        self.assertEqual(s["knx"], ["TP=connected"])

    def test_empty_overview(self):
        s = tool.summarize({})
        self.assertEqual((s["total"], s["offline_count"], s["offline_devices"]), (0, 0, []))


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


if __name__ == "__main__":
    unittest.main()
