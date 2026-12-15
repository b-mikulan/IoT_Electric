import re
import unittest
from pathlib import Path


class ComposeTest(unittest.TestCase):
    def test_port_mapping_follows_monitor_port(self):
        compose = (Path(__file__).parent.parent / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertRegex(compose, re.escape('"127.0.0.1:${MONITOR_PORT:-3010}:${MONITOR_PORT:-3010}"'))
        # the process gets the same value, also when it is set in the shell and not in .env
        self.assertIn('MONITOR_PORT: ${MONITOR_PORT:-3010}', compose)


if __name__ == "__main__":
    unittest.main()
