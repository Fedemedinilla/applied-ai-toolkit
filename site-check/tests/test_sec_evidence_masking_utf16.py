"""Review of sec-sitecheck-03: UTF-16 evidence that the first fix still stored unmasked.

The first fix reads a body as UTF-16 when it starts with a UTF-16 byte order
mark, or when the charset it declares is UTF-16 and it holds a zero byte. Three
gaps remained:

* the UTF-16 decode was strict: one lone surrogate, an odd length or a
  surrogate pair cut at the end sent the whole body to UTF-8, unmasked, while
  Response.text still reads it (errors="replace");
* one zero byte was enough: a UTF-8 page that declares UTF-16, holds one NUL
  byte and has an even length was read as UTF-16 noise and nothing was masked.
  Before the first fix it was masked as UTF-8;
* only page bodies passed their Content-Type. The tool reads robots.txt, the
  sitemaps and the feed in their declared charset, and the masking read them
  as UTF-8.
"""

from __future__ import annotations

import unittest
from collections.abc import Callable

import support  # noqa: F401
from support import TEST_KEY
from fakesite import Route
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

from sitecheck.artifacts import ArtifactStore
from sitecheck.credentials import Redactor

BASE = "https://www.colegio.test"
PERSON = "juana.titular@gmail.com"
PHONE = "11 5555-1234"
HTML_UTF16 = "text/html; charset=UTF-16"


def _stored(data: bytes, content_type: str | None = None) -> bytes:
    store = ArtifactStore(None, Redactor([TEST_KEY]))
    assert store.put_bytes("pagina.html", data, content_type=content_type)
    stored = store.read_bytes("pagina.html")
    assert stored is not None
    return stored


def _set_content_type(route: Route, content_type: str) -> None:
    route.headers = [(k, content_type if k.lower() == "content-type" else v) for k, v in route.headers]


class MalformedUtf16BodyTest(unittest.TestCase):
    """A UTF-16 body that a strict decode refuses is masked, and every other byte stays as it came."""

    PAGE = "﻿<p>" + PERSON + ", celular " + PHONE + "</p>"
    MASKED = "﻿<p>[correo], celular [numero]</p>"

    def test_a_body_with_one_lone_surrogate(self) -> None:
        data = (self.PAGE + "\ud800<p>fin</p>").encode("utf-16-le", "surrogatepass")
        self.assertEqual(_stored(data), (self.MASKED + "\ud800<p>fin</p>").encode("utf-16-le", "surrogatepass"))

    def test_a_body_of_odd_length(self) -> None:
        data = (self.PAGE + "<p>fin</p>").encode("utf-16-le")[:-1]
        self.assertEqual(_stored(data), (self.MASKED + "<p>fin</p>").encode("utf-16-le")[:-1])

    def test_a_body_that_ends_in_half_a_surrogate_pair(self) -> None:
        data = (self.PAGE + "\U0001f600").encode("utf-16-le")[:-2]
        self.assertEqual(_stored(data), (self.MASKED + "\U0001f600").encode("utf-16-le")[:-2])

    def test_a_declared_utf16_body_without_a_byte_order_mark_and_of_odd_length(self) -> None:
        data = (self.PAGE[1:] + "<p>fin</p>").encode("utf-16-le")[:-1]
        self.assertEqual(_stored(data, HTML_UTF16), (self.MASKED[1:] + "<p>fin</p>").encode("utf-16-le")[:-1])

    def test_e2e_a_utf16_home_with_one_lone_surrogate_keeps_no_address_or_phone(self) -> None:
        sc = school_scenario()
        home = sc.routes[f"{BASE}/"]
        page = home.body.decode("utf-8").replace("charset=utf-8", "charset=utf-16")
        page = page.replace("</main>", f"<p>{PERSON}, celular {PHONE}</p>\ud800</main>")
        home.body = ("﻿" + page).encode("utf-16-le", "surrogatepass")
        _set_content_type(home, HTML_UTF16)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        stored = r.evidence["home.html"].decode("utf-16-le", "replace")
        self.assertIn("Colegio Ejemplo", stored, "the evidence is the page")
        self.assertNotIn(PERSON, stored)
        self.assertNotIn(PHONE, stored)


class Utf8BodyThatDeclaresUtf16Test(unittest.TestCase):
    """A UTF-8 body that declares UTF-16 and holds a stray zero byte is masked as UTF-8, as before the first fix."""

    def test_a_body_with_one_zero_byte_and_an_even_length(self) -> None:
        data = f"<p>{PERSON}, celular {PHONE}</p>\x00<p>fin.</p>".encode("utf-8")
        self.assertEqual(len(data) % 2, 0, "an even length decodes as UTF-16 without an error")
        self.assertEqual(_stored(data, HTML_UTF16), "<p>[correo], celular [numero]</p>\x00<p>fin.</p>".encode("utf-8"))

    def test_e2e_a_utf8_home_that_declares_utf16_with_one_zero_byte(self) -> None:
        sc = school_scenario()
        home = sc.routes[f"{BASE}/"]
        body = home.body.replace(b"</main>", f"<p>{PERSON}, celular {PHONE}</p>\x00</main>".encode("utf-8"))
        home.body = body + b" " * (len(body) % 2)
        self.assertEqual(len(home.body) % 2, 0)
        _set_content_type(home, HTML_UTF16)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        stored = r.evidence["home.html"]
        self.assertIn(b"Colegio Ejemplo", stored, "the evidence is the page, in UTF-8")
        self.assertNotIn(PERSON.encode("utf-8"), stored)
        self.assertNotIn(PHONE.encode("utf-8"), stored)


class OtherBodiesFollowTheirContentTypeTest(unittest.TestCase):
    """robots.txt, the sitemaps and the feed in UTF-16 without a byte order mark, declared in Content-Type."""

    def _evidence(self, path: str, content_type: str, edit: Callable[[str], str], name: str) -> str:
        sc = school_scenario()
        route = sc.routes[f"{BASE}{path}"]
        route.body = edit(route.body.decode("utf-8")).encode("utf-16-le")
        _set_content_type(route, content_type)
        r = run_e2e(sc, default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertIn(name, r.evidence)
        return r.evidence[name].decode("utf-16-le", "replace")

    def test_e2e_robots_txt(self) -> None:
        stored = self._evidence("/robots.txt", "text/plain; charset=UTF-16", lambda t: f"# Contacto: {PERSON}\n{t}", "robots.txt")
        self.assertIn("User-agent", stored)
        self.assertNotIn(PERSON, stored)

    def test_e2e_feed(self) -> None:
        def edit(t: str) -> str:
            item = f"<item><title>Contacto</title><description>{PERSON}</description></item>"
            return t.replace('encoding="UTF-8"', 'encoding="UTF-16"').replace("</channel>", item + "</channel>")

        stored = self._evidence("/feed/", "application/rss+xml; charset=UTF-16", edit, "feed.xml")
        self.assertIn("<rss", stored)
        self.assertNotIn(PERSON, stored)

    def test_e2e_declared_sitemap(self) -> None:
        stored = self._evidence(
            "/sitemap_index.xml",
            "application/xml; charset=UTF-16",
            lambda t: t.replace("</sitemapindex>", f"<!-- {PERSON} --></sitemapindex>"),
            "sitemap.xml",
        )
        self.assertIn("<sitemapindex", stored)
        self.assertNotIn(PERSON, stored)

    def test_e2e_child_sitemap(self) -> None:
        stored = self._evidence(
            "/page-sitemap.xml",
            "application/xml; charset=UTF-16",
            lambda t: t.replace("</urlset>", f"<!-- {PERSON} --></urlset>"),
            "sitemap-hijo.xml",
        )
        self.assertIn("<urlset", stored)
        self.assertNotIn(PERSON, stored)


if __name__ == "__main__":
    unittest.main()
