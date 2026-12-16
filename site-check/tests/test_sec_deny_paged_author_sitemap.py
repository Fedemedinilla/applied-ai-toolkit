"""Security audit 2026-12 (sec-sitecheck-01, third pass): the paged author sitemap passes the deny list.

scope.py denies author-sitemap.xml, Yoast's sitemap of user names, but only
that exact name. Yoast and Rank Math serve the same list in pages through the
rewrite ``([^/]+?)-sitemap([0-9]+)?\\.xml$``, so /author-sitemap2.xml is page 2
and /author-sitemap01.xml reads as page 1. WordPress also matches rewrite rules
against the urldecoded path, so /author-sitemap%32.xml is page 2 as well. The
query form of the same pages (?sitemap=author&sitemap_n=2) is already denied.
The rewrite and the page numbers come from the plugins' source as remembered,
not checked against a live install [SIN VERIFICAR].

The sibling forms already take a page number: wp-sitemap-users- is a prefix,
the query forms end at "&", and /author/ and ?author= are prefixes too. The
controls below pin them so the fix cannot narrow them.
"""

from __future__ import annotations

import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

from sitecheck.scope import matches_deny_pattern

BASE = "https://www.colegio.test"
PAGED_AUTHOR_SITEMAPS = (
    "/author-sitemap2.xml",
    "/author-sitemap01.xml",
    "/author-sitemap%32.xml",
)
USERS_SITEMAP = (
    b'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    b"<url><loc>https://www.colegio.test/author/usuario-ficticio/</loc></url></urlset>"
)


class PagedAuthorSitemapTest(unittest.TestCase):
    def test_paged_author_sitemaps_are_denied(self) -> None:
        for path in PAGED_AUTHOR_SITEMAPS:
            with self.subTest(path=path):
                self.assertIsNotNone(matches_deny_pattern(path))

    def test_control_paged_siblings_already_denied(self) -> None:
        for path in (
            "/author-sitemap.xml",
            "/wp-sitemap-users-2.xml",
            "/wp-sitemap-users-01.xml",
            "/?sitemap=users&paged=2",
            "/?sitemap=author&sitemap_n=2",
            "/author/usuario-ficticio/page/2/",
            "/?author=1&paged=2",
        ):
            with self.subTest(path=path):
                self.assertIsNotNone(matches_deny_pattern(path))

    def test_control_other_paged_sitemaps_pass(self) -> None:
        for path in ("/post-sitemap2.xml", "/page-sitemap01.xml", "/category-sitemap.xml", "/sitemap_index.xml"):
            with self.subTest(path=path):
                self.assertIsNone(matches_deny_pattern(path))

    def test_e2e_a_paged_author_sitemap_declared_in_robots_is_never_requested(self) -> None:
        sc = school_scenario()
        robots = sc.routes[f"{BASE}/robots.txt"]
        declared = f"{BASE}/author-sitemap2.xml"
        robots.body = robots.body.replace(f"Sitemap: {BASE}/sitemap_index.xml".encode(), f"Sitemap: {declared}".encode())
        sc.routes[declared] = Route(200, [("Content-Type", "application/xml")], USERS_SITEMAP)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertNotIn(declared, r.site_urls)
        self.assertNotIn("sitemap.xml", r.evidence)

    def test_e2e_a_paged_author_sitemap_first_in_the_index_is_never_requested(self) -> None:
        sc = school_scenario()
        index = sc.routes[f"{BASE}/sitemap_index.xml"]
        child = f"{BASE}/author-sitemap01.xml"
        index.body = index.body.replace(f"{BASE}/page-sitemap.xml".encode(), child.encode(), 1)
        sc.routes[child] = Route(200, [("Content-Type", "application/xml")], USERS_SITEMAP)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertNotIn(child, r.site_urls)


if __name__ == "__main__":
    unittest.main()
