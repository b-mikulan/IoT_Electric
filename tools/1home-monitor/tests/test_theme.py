import re
import unittest
from pathlib import Path

CSS = (Path(__file__).parent.parent / "static" / "style.css").read_text(encoding="utf-8")


def tokens(block: str) -> dict:
    return dict(re.findall(r"(--[\w-]+):\s*([^;]+);", block))


class ThemeTest(unittest.TestCase):
    def test_dark_blocks_match_and_cover_light_tokens(self):
        light = tokens(CSS[CSS.index(":root {"):CSS.index("}", CSS.index(":root {"))])
        chosen = CSS[CSS.index(':root[data-theme="dark"] {'):]
        chosen = tokens(chosen[:chosen.index("}")])
        system = CSS[CSS.index(':root:not([data-theme="light"]) {'):]
        system = tokens(system[:system.index("}")])
        self.assertEqual(chosen, system)
        colours = {k for k, v in light.items() if v.startswith(("#", "rgba"))}
        self.assertEqual(colours - chosen.keys(), set())
