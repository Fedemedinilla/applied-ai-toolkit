"""Requests to a subdomain of the measured site that is on the exclusion list.

README, "Passive only, and why": the exclusion list is checked before any request and an
excluded domain gets zero requests. An entry such as "campus.colegio.test" covers only that
site under colegio.test, so the measured site itself is still read. That site chooses where
several requests go: the Sitemap: line of robots.txt, the first child of a sitemap index, the
feed, the hreflang pages and every redirect. None of them may reach the excluded subdomain.
"""

from __future__ import annotations

import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import HTML, RunResult, run_e2e, small_home
from sitefixtures import default_apis, school_scenario

BASE = "https://www.colegio.test"
OUT = "https://campus.colegio.test"
XML = [("Content-Type", "application/xml")]
TEXT = [("Content-Type", "text/plain")]


def _index(url: str) -> bytes:
    return f"<sitemapindex><sitemap><loc>{url}</loc></sitemap></sitemapindex>".encode()


class ExcludedSubdomainTest(unittest.TestCase):
    def _run(self, sc) -> RunResult:  # type: ignore[no-untyped-def]
        r = run_e2e(sc, default_apis(), exclude="campus.colegio.test asked on 2026-12-01\n")
        self.assertIn(f"{BASE}/", r.site_urls, r.err[-300:])
        self.assertEqual([u for u in r.site_urls if u.startswith(OUT)], [])
        return r

    def _home_with(self, tag: str):  # type: ignore[no-untyped-def]
        sc = school_scenario()
        sc.routes[f"{BASE}/"] = Route(200, HTML, small_home().replace(b"</head>", tag.encode() + b"</head>"))
        return sc

    def test_a_declared_sitemap_there_gets_no_request_and_the_run_says_why(self) -> None:
        sc = school_scenario()
        sc.routes[f"{BASE}/robots.txt"] = Route(200, TEXT, f"User-agent: *\nSitemap: {OUT}/sitemap.xml\n".encode())
        sc.routes[f"{OUT}/sitemap.xml"] = Route(200, XML, b"<urlset></urlset>")
        r = self._run(sc)
        self.assertIn(b'"motivo": "excluded"', r.evidence["alcance.json"])

    def test_the_first_child_of_a_sitemap_index_there_gets_no_request(self) -> None:
        sc = school_scenario()
        sc.routes[f"{BASE}/robots.txt"] = Route(200, TEXT, f"User-agent: *\nSitemap: {BASE}/index.xml\n".encode())
        sc.routes[f"{BASE}/index.xml"] = Route(200, XML, _index(f"{OUT}/child.xml"))
        sc.routes[f"{OUT}/child.xml"] = Route(200, XML, b"<urlset></urlset>")
        self._run(sc)

    def test_a_feed_there_gets_no_request(self) -> None:
        self._run(self._home_with(f'<link rel="alternate" type="application/rss+xml" href="{OUT}/feed/">'))

    def test_a_hreflang_page_there_gets_no_request(self) -> None:
        self._run(self._home_with(f'<link rel="alternate" hreflang="en" href="{OUT}/en/">'))

    def test_a_redirect_of_the_home_there_is_not_followed_and_ends_in_exit_10(self) -> None:
        sc = school_scenario()
        sc.routes[f"{BASE}/"] = Route(302, [("Location", f"{OUT}/")], b"")
        sc.routes[f"{OUT}/"] = Route(200, HTML, small_home())
        self.assertEqual(self._run(sc).code, 10)

    def test_a_host_under_it_that_is_no_valid_name_gets_no_request_either(self) -> None:
        # A browser and the DNS accept these names, and the site chooses them.
        for label in ("a_b", "-x", "x-", "b.a_b", "a_b.c"):
            with self.subTest(label=label):
                there = f"https://{label}.campus.colegio.test"
                sc = school_scenario()
                sc.routes[f"{BASE}/robots.txt"] = Route(200, TEXT, f"User-agent: *\nSitemap: {there}/sitemap.xml\n".encode())
                sc.routes[f"{there}/sitemap.xml"] = Route(200, XML, b"<urlset></urlset>")
                r = self._run(sc)
                self.assertEqual([u for u in r.site_urls if "campus" in u], [])
                self.assertIn(b'"motivo": "excluded"', r.evidence["alcance.json"])

    def test_control_the_site_itself_is_measured_as_before(self) -> None:
        listed = run_e2e(school_scenario(), default_apis(), exclude="campus.colegio.test\n")
        plain = run_e2e(school_scenario(), default_apis())
        self.assertEqual((listed.code, listed.site_urls), (plain.code, plain.site_urls))


if __name__ == "__main__":
    unittest.main()
