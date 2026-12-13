"""Security audit 2026-12 (sec-sitecheck-01): the query forms of the user lists pass the deny list.

scope.py denies the path forms of WordPress's user lists (/wp-json,
wp-sitemap-users-N.xml, author-sitemap.xml) and the query form ?rest_route=,
"even when linked" (README, "Passive only, and why"; "What it does not do": no
user enumeration). The same lists answer under query forms the deny list does
not know:

* /?sitemap=users&paged=1: WordPress core's user sitemap on a site without
  pretty permalinks (the form core itself writes in robots.txt and the index);
* /?sitemap=author: Yoast's author-sitemap.xml through its query variable;
* /?rest.route=, /?rest+route=, /?rest[route=: PHP turns ".", " " and an
  unmatched "[" in a parameter name into "_", so WordPress reads rest_route.
"""

from __future__ import annotations

import unittest

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

from sitecheck.endpoints import Endpoints
from sitecheck.scope import Purpose, ScopeGuard, matches_deny_pattern

BASE = "https://www.colegio.test"
QUERY_FORMS = (
    "/?sitemap=users&paged=1",
    "/?sitemap=author",
    "/?rest.route=/wp/v2/users",
    "/?rest+route=/wp/v2/users",
    "/?rest[route=/wp/v2/users",
)
USERS_SITEMAP = (
    b'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    b"<url><loc>https://www.colegio.test/author/usuario-ficticio/</loc></url></urlset>"
)


class UserListQueryFormsTest(unittest.TestCase):
    def test_query_forms_of_the_user_lists_are_denied(self) -> None:
        for path in QUERY_FORMS:
            with self.subTest(path=path):
                self.assertIsNotNone(matches_deny_pattern(path))

    def test_control_the_forms_already_denied(self) -> None:
        for path in ("/?rest_route=/wp/v2/users", "/wp-json/wp/v2/users", "/wp-sitemap-users-1.xml", "/author-sitemap.xml", "/?author=1"):
            with self.subTest(path=path):
                self.assertIsNotNone(matches_deny_pattern(path))

    def test_a_linked_query_form_is_not_admitted(self) -> None:
        guard = ScopeGuard("colegio.test", f"{BASE}/", Endpoints.for_test("http://127.0.0.1:9"), test_loopback=True)
        guard.set_canonical(f"{BASE}/")
        urls = [BASE + p for p in QUERY_FORMS]
        self.assertEqual(guard.admit_linked(urls, purpose=Purpose.LINK_CHECK, source="home <a href>"), [])

    def test_e2e_a_user_sitemap_declared_in_robots_is_never_requested(self) -> None:
        sc = school_scenario()
        robots = sc.routes[f"{BASE}/robots.txt"]
        robots.body = robots.body.replace(f"Sitemap: {BASE}/sitemap_index.xml".encode(), f"Sitemap: {BASE}/?sitemap=users&paged=1".encode())
        sc.routes[f"{BASE}/?sitemap=users&paged=1"] = Route(200, [("Content-Type", "application/xml")], USERS_SITEMAP)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertNotIn(f"{BASE}/?sitemap=users&paged=1", r.site_urls)
        self.assertNotIn("sitemap.xml", r.evidence)


if __name__ == "__main__":
    unittest.main()
