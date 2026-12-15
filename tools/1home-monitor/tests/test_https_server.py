import unittest
from unittest.mock import patch

from https_server import GCE_IP, public_https, resolve_ip


class PublicHttpsTest(unittest.TestCase):
    @patch("https_server.subprocess.Popen")
    @patch("https_server.build_opener")
    def test_local_only_without_config(self, opener, start):
        with public_https("", 3010) as host:
            self.assertIsNone(host)
        opener.assert_not_called()
        start.assert_not_called()

    @patch("https_server.subprocess.Popen")
    @patch("https_server.build_opener")
    def test_gce_ip_and_child_lifecycle(self, opener, start):
        metadata = opener.return_value.open
        metadata.return_value.__enter__.return_value.read.return_value = b"8.8.8.8\n"
        process = start.return_value
        process.poll.return_value = None
        with public_https("auto", 3011) as host:
            self.assertEqual(host, "8.8.8.8:8443")
            request = metadata.call_args.args[0]
            self.assertEqual(request.full_url, GCE_IP)
            self.assertEqual(request.get_header("Metadata-flavor"), "Google")
            env = start.call_args.kwargs["env"]
            self.assertEqual(env["PUBLIC_IP"], "8.8.8.8")
            self.assertEqual(env["APP_PORT"], "3011")
            self.assertNotIn("MONITOR_SECRET_KEY", env)
            process.terminate.assert_not_called()
        process.terminate.assert_called_once()
        process.wait.assert_called_once()

    @patch("https_server.subprocess.Popen")
    @patch("https_server.build_opener", side_effect=TimeoutError)
    def test_missing_metadata_keeps_local_access(self, opener, start):
        with public_https("auto", 3010) as host:
            self.assertIsNone(host)
        start.assert_not_called()

    def test_requires_public_ipv4(self):
        for value in ["127.0.0.1", "10.0.0.1", "169.254.169.254", "224.0.0.1", "::1", "example.com"]:
            with self.assertRaises(ValueError):
                resolve_ip(value)
