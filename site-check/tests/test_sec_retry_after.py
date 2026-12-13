"""Security audit 2026-12 (sec-sitecheck-02): a Retry-After too large for a float.

README, "Passive only, and why": a "slow down" answer (429, 503 with
Retry-After) stops the site phase; the tool waits once, retries that URL once
and cuts the host on the next signal. HttpClient._retry_after turns an all-digit
value into float(int(value)): a value above 1.8e308 overflows (OverflowError), and
4,301 digits or more exceed Python's int-from-string limit (ValueError). Neither
is caught, so the site that asked to slow down either aborts the run (on the
home: exit 1 and no report) or is not cut at all (later steps keep requesting).
"""

from __future__ import annotations

import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

BASE = "https://www.colegio.test"
HUGE_VALUES = ("9" * 400, "9" * 5000)


def _busy(retry_after: str) -> Route:
    return Route(429, [("Content-Type", "text/html"), ("Retry-After", retry_after)], b"<html><body>Too many</body></html>")


class HugeRetryAfterTest(unittest.TestCase):
    def test_a_429_home_with_a_huge_retry_after_is_a_block_not_a_crash(self) -> None:
        for value in HUGE_VALUES:
            with self.subTest(digits=len(value)):
                sc = school_scenario()
                sc.routes[f"{BASE}/"] = _busy(value)
                r = run_e2e(sc, default_apis())
                self.assertNotIn("Unexpected error", r.err)
                self.assertEqual(r.code, 3, r.err[-300:])

    def test_a_429_mid_run_with_a_huge_retry_after_still_cuts_the_host(self) -> None:
        for value in HUGE_VALUES:
            with self.subTest(digits=len(value)):
                sc = school_scenario()
                sc.routes[f"{BASE}/robots.txt"] = _busy(value)
                r = run_e2e(sc, default_apis())
                assert r.datos is not None
                self.assertTrue(r.datos["meta"]["sitio_cortado"], "the site asked to slow down: the host is cut")
                after = r.site_urls[r.site_urls.index(f"{BASE}/robots.txt") :]
                self.assertEqual(after, [f"{BASE}/robots.txt", f"{BASE}/robots.txt"], "one retry, then nothing")

    def test_control_retry_after_120_waits_retries_once_and_cuts(self) -> None:
        sc = school_scenario()
        sc.routes[f"{BASE}/robots.txt"] = _busy("120")
        r = run_e2e(sc, default_apis())
        assert r.datos is not None
        self.assertTrue(r.datos["meta"]["sitio_cortado"])
        after = r.site_urls[r.site_urls.index(f"{BASE}/robots.txt") :]
        self.assertEqual(after, [f"{BASE}/robots.txt", f"{BASE}/robots.txt"])

    def test_control_retry_after_120_on_the_home_is_exit_3(self) -> None:
        sc = school_scenario()
        sc.routes[f"{BASE}/"] = _busy("120")
        self.assertEqual(run_e2e(sc, default_apis()).code, 3)


if __name__ == "__main__":
    unittest.main()
