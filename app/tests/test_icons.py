"""Grouped suite: the app's two approved icon drawings, read as SVG.

Both must parse as square SVG on the approved sepia-to-indigo tile and draw no text,
since a font would not travel into the icon build. Nothing is drawn or built here.

Entry point assumptions: run by `test_app.py`'s `load_tests` hook, or alone; it reads
only the two drawings in `icon/` beside this folder.
"""

from __future__ import annotations

import unittest
import xml.etree.ElementTree as ElementTree
from pathlib import Path

_SVG_NS = "{http://www.w3.org/2000/svg}"
_ICON_DIR = Path(__file__).resolve().parents[1] / "icon"
#: The approved tile's two ends, sepia at the top left and indigo at the bottom right.
_TILE_COLORS = ("#9B7444", "#262B6E")


def _parse_svg(path: Path) -> ElementTree.Element:
    """The root element of the SVG file at *path*."""
    return ElementTree.parse(path).getroot()


class IconTest(unittest.TestCase):
    """The two approved drawings: both parse as square SVG on the sepia-to-indigo tile."""

    def test_both_parse_as_square_svg(self) -> None:
        """Each drawing is an SVG document with a square view box."""
        for name in ("app-icon.svg", "app-icon-small.svg"):
            with self.subTest(icon=name):
                root = _parse_svg(_ICON_DIR / name)
                self.assertEqual(root.tag, _SVG_NS + "svg")
                _, _, width, height = root.get("viewBox", "").split()
                self.assertEqual(width, height)

    def test_both_draw_the_approved_tile(self) -> None:
        """The tile runs from the approved sepia to the approved indigo in each."""
        for name in ("app-icon.svg", "app-icon-small.svg"):
            stops = {
                (stop.get("stop-color") or "").upper()
                for stop in _parse_svg(_ICON_DIR / name).iter(_SVG_NS + "stop")
            }
            for color in _TILE_COLORS:
                with self.subTest(icon=name, color=color):
                    self.assertIn(color, stops)

    def test_neither_draws_text(self) -> None:
        """No letters, at any size: a font would not travel into the icon build."""
        for name in ("app-icon.svg", "app-icon-small.svg"):
            with self.subTest(icon=name):
                root = _parse_svg(_ICON_DIR / name)
                self.assertEqual(list(root.iter(_SVG_NS + "text")), [])


if __name__ == "__main__":  # pragma: no cover - the suite's direct entry point
    unittest.main()
