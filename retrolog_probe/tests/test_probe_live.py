"""Live boundary test: two real requests to Letterboxd, through the real fetch.

The end-to-end smoke test at the network boundary that the unit tests' fakes cannot
give: the real ``bounded_fetch.get_no_follow_url``, the real site, and its real
answers. It sends two public TMDb ids and nothing else (no cookie, no account), two
seconds apart:
Metropolis (1927), which Letterboxd has, and an id far past any TMDb has issued, which
it cannot have.

Skipped when ``RETROLOG_RESOLVE_OFFLINE`` is ``1``, the switch that skips every test
of these tools that reaches a network service. Also skipped, naming the status, when
Letterboxd refuses the client outright (403, or 429 for rate limiting): that is the site
declining automated requests, which says nothing about whether a film is listed, so it
is no verdict on the code under test. Any other answer, including a wrong verdict, still
fails.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

_TESTS = Path(__file__).resolve().parent
_TOOL = _TESTS.parent
sys.path.insert(0, str(_TOOL / "src"))
import probe_client  # noqa: E402 - after the sys.path insert above
from probe_verdict import Outcome  # noqa: E402 - after the sys.path insert above

_OFFLINE = os.environ.get("RETROLOG_RESOLVE_OFFLINE") == "1"
# Seconds per request: generous, since a public site can be slow.
_TIMEOUT = 30.0
# Seconds between the two requests, the tool's own default pace.
_INTERVAL = 2.0
_PRESENT_ID = "19"
_MISSING_ID = "999999999"
# The answers that mean the site refused this client, not that it judged the film.
_REFUSALS = frozenset({Outcome("unknown", "HTTP 403"), Outcome("unknown", "HTTP 429")})


@unittest.skipIf(_OFFLINE, "RETROLOG_RESOLVE_OFFLINE=1 skips the live tests")
class LiveTest(unittest.TestCase):
    def probe_or_skip(self, prober: probe_client.Prober, tmdb_id: str) -> Outcome:
        """Probe *tmdb_id*, skipping the test when Letterboxd refuses the client."""
        outcome = prober.probe(tmdb_id)
        if outcome in _REFUSALS:
            self.skipTest(f"Letterboxd refused the live probe ({outcome.reason})")
        return outcome

    def test_a_film_letterboxd_has_is_present_and_one_it_lacks_is_missing(self) -> None:
        prober = probe_client.Prober(timeout=_TIMEOUT, interval=_INTERVAL)
        self.assertEqual(self.probe_or_skip(prober, _PRESENT_ID), Outcome("present"))
        self.assertEqual(self.probe_or_skip(prober, _MISSING_ID), Outcome("missing"))


if __name__ == "__main__":
    unittest.main()
