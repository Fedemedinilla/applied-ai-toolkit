"""Security audit 2026-12 (sec-sitecheck-01, second pass): sitemap values WordPress cleans to a user list.

The first pass denies ``?sitemap=users`` and ``?sitemap=author`` and reads the
parameter names as PHP rewrites them. WordPress also cleans the value before it
looks up the sitemap provider: render_sitemaps() (class-wp-sitemaps.php) runs
sanitize_text_field() on it, which strips tags, turns each run of whitespace
into one space, trims, and removes %xx octets until none are left. So
``users+``, ``%20users``, ``users%09``, ``users%2500`` and ``users%3Cb%3E``
all serve the user sitemap, and so do spellings split by a tag or an octet
(``us%3Cb%3Eers``, ``us%2541ers``). A PHP 8.3 replay of sanitize_text_field
reads every value below as "users" or "author". Not checked against a live
WordPress install [SIN VERIFICAR].
"""

from __future__ import annotations

import time
import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

from sitecheck.scope import matches_deny_pattern

BASE = "https://www.colegio.test"
CLEANED_TO_A_USER_LIST = (
    "/?sitemap=users+&paged=1",
    "/?sitemap=%20users&paged=1",
    "/?sitemap=users%2500&paged=1",
    "/?sitemap=users%09",
    "/?sitemap=users%3Cb%3E",
    "/?sitemap=posts&sitemap=users+",
    "/?sitemap=author%20",
    "/?sitemap=us%3Cb%3Eers",
    "/?sitemap=us%2541ers",
    # strip_tags skips a ">" inside quotes: WordPress reads "users", a regex strip "users\">".
    "/?sitemap=users%3Ca%20b%3D%22%3E%22%3E",
)
USERS_SITEMAP = (
    b'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    b"<url><loc>https://www.colegio.test/author/usuario-ficticio/</loc></url></urlset>"
)


class SitemapValueAsWordPressReadsItTest(unittest.TestCase):
    def test_values_wordpress_cleans_to_a_user_list_are_denied(self) -> None:
        for path in CLEANED_TO_A_USER_LIST:
            with self.subTest(path=path):
                self.assertIsNotNone(matches_deny_pattern(path))

    def test_control_other_sitemaps_pass(self) -> None:
        for path in (
            "/?sitemap=posts+",
            "/?sitemap=posts&sitemap-subtype=post&paged=1",
            "/?sitemap=taxonomies&sitemap-subtype=category",
            "/?sitemap=index",
            "/?sitemap=usuarios-del-colegio",
        ):
            with self.subTest(path=path):
                self.assertIsNone(matches_deny_pattern(path))

    def test_a_long_nested_octet_value_is_decided_quickly(self) -> None:
        # WordPress removes "%41" and then finds the next one: replaying that loop
        # takes about 10 s in Python on these 150 KB.
        path = "/?sitemap=users" + "%25" * 30_000 + "41" * 30_000
        start = time.perf_counter()
        denied = matches_deny_pattern(path)
        elapsed = time.perf_counter() - start
        self.assertIsNotNone(denied)
        self.assertLess(elapsed, 2.0)

    def test_e2e_a_cleaned_user_sitemap_declared_in_robots_is_never_requested(self) -> None:
        sc = school_scenario()
        robots = sc.routes[f"{BASE}/robots.txt"]
        declared = f"{BASE}/?sitemap=users+&paged=1"
        robots.body = robots.body.replace(f"Sitemap: {BASE}/sitemap_index.xml".encode(), f"Sitemap: {declared}".encode())
        sc.routes[declared] = Route(200, [("Content-Type", "application/xml")], USERS_SITEMAP)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertNotIn(declared, r.site_urls)
        self.assertNotIn("sitemap.xml", r.evidence)


if __name__ == "__main__":
    unittest.main()
