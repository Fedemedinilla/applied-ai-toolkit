"""Holds the README's "Passive only, and why": which addresses are never asked for even when
the page links them, how narrow each admission is, what happens at the second "slow down"
answer, and that --pause and --max-requests reach the client of a real run.
"""

from __future__ import annotations

import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from sitecheck.config import RunConfig
from sitecheck.endpoints import Endpoints
from sitecheck.scope import Purpose, RedirectVerdict, ScopeError, ScopeGuard
from sitecheck.services import build_services
from sitefixtures import default_apis, school_scenario
from support import patched_env, temp_dir

SITE = "https://www.example.org"
BASE = "https://www.colegio.test"


def _guard() -> ScopeGuard:
    with patched_env(SITE_CHECK_CONTROL_DOMAIN="control.example"):
        endpoints = Endpoints()
    guard = ScopeGuard("example.org", f"{SITE}/", endpoints)
    guard.set_canonical(f"{SITE}/")
    return guard


class DeniedEvenWhenLinkedTest(unittest.TestCase):
    def test_license_and_sensitive_files_are_never_admitted(self) -> None:
        guard = _guard()
        for path in (
            "/license.txt",
            "/wp-config.php",
            "/backup/db.sql",
            "/web.old",
            "/sitio.7z",
            "/sitio.rar",
            "/wp-content/sitio.bak",
            "/phpinfo.php",
            "/info.php",
        ):
            with self.subTest(path=path):
                admitted = guard.admit_linked([SITE + path], purpose=Purpose.LINK_CHECK, source="home <a href>")
                self.assertEqual(admitted, [])
                with self.assertRaises(ScopeError):
                    guard.check("GET", SITE + path, Purpose.LINK_CHECK)

    def test_control_an_ordinary_page_is_admitted(self) -> None:
        page = f"{SITE}/informacion.php"
        self.assertEqual(_guard().admit_linked([page], purpose=Purpose.LINK_CHECK, source="home <a href>"), [page])


class NarrowAdmissionsTest(unittest.TestCase):
    def test_the_control_site_gets_the_path_slash_and_nothing_else(self) -> None:
        guard = _guard()
        guard.check("GET", "https://control.example/", Purpose.CONTROL)
        for url in ("https://control.example/?q=1", "https://control.example/a"):
            with self.subTest(url=url), self.assertRaises(ScopeError):
                guard.check("GET", url, Purpose.CONTROL)

    def test_the_rdap_redirect_must_be_https(self) -> None:
        verdict = _guard().redirect_verdict(
            "https://rdap.org/domain/example.org", "http://rdap.example.net:443/domain/example.org", Purpose.RDAP, 1
        )
        self.assertIs(verdict, RedirectVerdict.LEAVE)

    def test_one_feed_and_no_sitemap_child_without_a_sitemap(self) -> None:
        guard = _guard()
        self.assertFalse(guard.admit_sitemap_child(f"{SITE}/page-sitemap.xml"))
        self.assertTrue(guard.admit_feed(f"{SITE}/feed/"))
        self.assertFalse(guard.admit_feed(f"{SITE}/comments/feed/"))
        for url, purpose in ((f"{SITE}/comments/feed/", Purpose.FEED), (f"{SITE}/page-sitemap.xml", Purpose.SITEMAP_CHILD)):
            with self.subTest(url=url), self.assertRaises(ScopeError):
                guard.check("GET", url, purpose)


class SlowDownTest(unittest.TestCase):
    def test_the_second_slow_down_answer_cuts_the_host_without_another_retry(self) -> None:
        class Routes(dict):
            """robots.txt asks to slow down once, then answers; the sitemap index always does."""

            robots_asked = 0

            def get(self, url, default=None):  # type: ignore[no-untyped-def]
                if url == f"{BASE}/robots.txt":
                    self.robots_asked += 1
                    if self.robots_asked == 1:
                        return Route(429, [("Retry-After", "1")], b"")
                if url == f"{BASE}/sitemap_index.xml":
                    return Route(429, [("Retry-After", "1")], b"")
                return super().get(url, default)

        sc = school_scenario()
        sc.routes = Routes(sc.routes)
        r = run_e2e(sc, default_apis())
        assert r.datos is not None
        self.assertEqual(r.site_urls.count(f"{BASE}/robots.txt"), 2, "the first signal: wait and retry once")
        self.assertEqual(r.site_urls.count(f"{BASE}/sitemap_index.xml"), 1, "the next signal: no retry")
        self.assertEqual(r.site_urls[-1], f"{BASE}/sitemap_index.xml", "and nothing after it")
        self.assertTrue(r.datos["meta"]["sitio_cortado"])


class RealRunPaceAndBudgetTest(unittest.TestCase):
    """The client of a real run (no test hooks). reserve_site_slot sends nothing."""

    def test_a_longer_pause_and_a_lower_budget_reach_the_client(self) -> None:
        waits: list[float] = []
        with temp_dir() as tmp, patched_env(SITE_CHECK_CONTROL_DOMAIN="control.example"):
            config = RunConfig(url=f"{SITE}/", out_root=tmp, pace_seconds=10.0, site_budget=4)
            http = build_services(config, tmp / "evidence", sleeper=waits.append).http
            answers = [http.reserve_site_slot("www.example.org", Purpose.TLS) for _ in range(5)]
        self.assertEqual(answers, [None, None, None, None, "budget"])
        self.assertEqual(len(waits), 3, "no pause before the first request")
        for wait in waits:
            self.assertGreaterEqual(wait, 10.0)


if __name__ == "__main__":
    unittest.main()
