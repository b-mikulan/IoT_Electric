import unittest

from mask import mask_json, mask_text, secrets_for


class MaskTest(unittest.TestCase):
    def test_mask_host_only(self):
        s = secrets_for("https://a403.example.com/mcp", None)
        out = mask_text("ConnectError: getaddrinfo failed for a403.example.com", s)
        self.assertNotIn("a403.example.com", out)
        self.assertIn("***", out)

    def test_mask_host_port_and_case(self):
        s = secrets_for("https://Host.Example:8443/x/mcp", None)
        for leak in ("host.example:8443", "HOST.EXAMPLE", "/x/mcp", "HTTPS://host.example:8443/x/mcp"):
            self.assertNotIn(leak.lower(), mask_text(f"err {leak} end", s).lower())

    def test_mask_token(self):
        s = secrets_for("https://h.example/mcp", "tok-xyz")
        self.assertEqual(mask_text("bad tok-xyz", s), "bad ***")

    def test_mask_json_nested(self):
        s = secrets_for("https://h.example/mcp", None)
        out = mask_json({"a": ["see https://h.example/mcp"], "h.example": 1, "n": 5}, s)
        self.assertNotIn("h.example", repr(out))
        self.assertEqual(out["n"], 5)

    def test_mask_query(self):
        s = secrets_for("https://h.example/mcp?k=abc", None)
        self.assertNotIn("k=abc", mask_text("err /mcp?k=abc", s))

    def test_root_path_not_masked(self):
        self.assertNotIn("/", secrets_for("https://h.example/", None))


if __name__ == "__main__":
    unittest.main()
