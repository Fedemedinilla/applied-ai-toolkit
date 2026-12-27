"""What a page written against the tool costs it: a run that ends without a report, or never ends.

The measured site writes the HTML (up to 5 MiB), its headers (64 KiB a line) and its
robots.txt (512 KiB). The total deadline of a run times the network only, so text that takes
quadratic time or memory to read keeps the run busy for hours, or until the machine has no
memory left, and no report is written.

The time tests count CPU, not the clock. On the machine where they were written (2026-12-22)
each input took from 3 to 20 seconds before the fix, and less than a fifth of its limit after
it. Every input is a small part of what the tool reads.
"""

from __future__ import annotations

import json
import time
import tracemalloc
import unittest
from collections.abc import Callable

import support  # noqa: F401
from fakesite import Route
from fixhelp import run_e2e
from obsfactory import html_page, make_ctx, make_obs
from sitefixtures import default_apis, school_scenario

from sitecheck import collect, fmt, gate, httpclient, sitemapfeed, wpapi
from sitecheck.artifacts import mask_personal_data
from sitecheck.checks import a11y, content, security, seo
from sitecheck.htmlextract import extract_page, parse_link_header
from sitecheck.links import discover_links, select_interna, select_link_checks
from sitecheck.robots import is_allowed, parse_robots

BASE = "https://www.colegio.test"
HOME = f"{BASE}/"
LIMIT_BYTES = 20_000_000
# Python refuses to turn more than 4,300 digits into an int, and html.unescape does it.
HUGE = "&#" + "9" * 5_000 + ";"


class HugeCharacterReferenceTest(unittest.TestCase):
    """5 KB of digits in one character reference, which html.unescape answers with a ValueError."""

    def _run(self, marker: str, replacement: str):  # type: ignore[no-untyped-def]
        sc = school_scenario()
        home = sc.routes[HOME]
        body = home.body.replace(marker.encode(), replacement.encode(), 1)
        self.assertNotEqual(body, home.body, "the fixture has the marker")
        sc.routes[HOME] = Route(home.status, list(home.headers), body, gzip=home.gzip)
        return run_e2e(sc, default_apis())

    def test_on_the_home_it_does_not_stop_the_report(self) -> None:
        r = self._run("</body>", f"<p>{HUGE}</p></body>")
        self.assertNotIn("Unexpected error", r.err)
        self.assertIn("report.md", r.files)

    def test_escaped_twice_in_the_title_it_does_not_stop_a_check(self) -> None:
        r = self._run("<title>", f"<title>{HUGE.replace('&', '&amp;')} ")
        assert r.datos is not None
        self.assertEqual(r.datos["meta"]["errores"], [])

    def test_the_page_is_read_when_it_is_in_the_text_or_in_an_attribute(self) -> None:
        for where in (f"<p>{HUGE}</p><h1>Hola</h1>", f'<a href="/x" title="{HUGE}">x</a><h1>Hola</h1>'):
            with self.subTest(where=where[:12]):
                self.assertIn("Hola", extract_page(f"<html><body>{where}</body></html>", HOME).visible_text)

    def test_the_links_after_it_are_found(self) -> None:
        links = discover_links(f'<p>{HUGE}</p><a href="/contacto/">Contacto</a>', HOME)
        self.assertEqual(links.anchors, [f"{BASE}/contacto/"])

    def test_a_wrapper_home_is_still_seen_as_a_wrapper(self) -> None:
        body = f'<html><head><meta http-equiv="refresh" content="0;url=/inicio/"></head><body>{HUGE}</body></html>'
        resp = httpclient.Response(url=HOME, final_url=HOME, purpose="home", kind="site", status=200, body=body.encode())  # type: ignore[arg-type]
        wrapper = gate.home_wrapper(resp, "www.colegio.test")
        self.assertEqual(getattr(wrapper, "kind", None), "meta-refresh")

    def test_the_sitemap_is_read(self) -> None:
        doc = sitemapfeed.parse_sitemap(f"<urlset><url><loc>{HUGE}</loc></url><url><loc>{HOME}</loc></url></urlset>")
        self.assertEqual(doc.locs[-1], HOME)

    def test_control_an_ordinary_reference_reads_as_before(self) -> None:
        page = extract_page("<p>&#241;&#0000000000000000000000241;&#xF1;&#999999999;</p>", HOME)
        self.assertEqual(page.visible_text, "ñññ\ufffd")


class _CostTest(unittest.TestCase):
    limit_seconds = 1.0

    def fast(self, call: Callable[[], object]) -> None:
        start = time.process_time()
        call()
        self.assertLess(time.process_time() - start, self.limit_seconds)

    def small(self, call: Callable[[], object], what: str) -> None:
        tracemalloc.start()
        try:
            kept = call()
            size = tracemalloc.get_traced_memory()[0]
        finally:
            tracemalloc.stop()
        self.assertIsNotNone(kept)
        self.assertLess(size, LIMIT_BYTES, what)


class PatternTimeTest(_CostTest):
    """Patterns run over text of the site."""

    def test_the_copyright_year_of_a_20_kb_footer(self) -> None:
        page = extract_page(f"<footer>{'© ' * 10_000}</footer>", HOME)
        self.fast(lambda: content._footer_year(page))

    def test_the_wordpress_generator_in_16_kb_of_meta_tags(self) -> None:
        html = '<meta name="generator" ' * 700
        self.fast(lambda: [rx.search(html) for rx in collect._WP_GENERATOR_RES])

    def test_the_charset_of_a_30_kb_content_type_header(self) -> None:
        self.fast(lambda: httpclient._CHARSET_RE.search("text/html; charset=" + " " * 30_000 + "!"))

    def test_the_charset_in_the_first_2_kb_of_the_body(self) -> None:
        head = ("<meta " * 170 + " charset=" + " " * 1_020 + "!")[:2048]
        self.fast(lambda: httpclient._META_CHARSET_RE.search(head))

    def test_a_60_kb_link_header(self) -> None:
        self.fast(lambda: parse_link_header("<" * 60_000))

    def test_the_version_in_a_60_kb_server_header(self) -> None:
        self.fast(lambda: security._ANY_VERSION_RE.search("1" * 60_000))

    def test_a_50_kb_title_as_the_report_quotes_it(self) -> None:
        self.fast(lambda: fmt.sanitize_site_text("a." * 25_000, 80))

    def test_a_40_kb_viewport(self) -> None:
        self.fast(lambda: a11y._VIEWPORT_PAIR_RE.findall("a" * 40_000))

    def test_the_50_kb_height_of_an_iframe(self) -> None:
        self.fast(lambda: gate._is_full_size({"height": "100" + " " * 50_000 + "x"}))

    def test_the_version_in_a_130_kb_asset_address(self) -> None:
        self.fast(lambda: wpapi.core_version_from_assets([BASE + "/wp-includes/" * 10_000]))


class OrganizationCountTest(_CostTest):
    """The home's JSON-LD can describe as many organizations as fit in the page."""

    @staticmethod
    def _organizations(blocks: list[list[dict[str, str]]]) -> object:
        scripts = "".join(f'<script type="application/ld+json">{json.dumps(b)}</script>' for b in blocks)
        obs = make_obs(html_page(scripts))
        finding = seo.evaluate_vis07(obs, make_ctx(obs))
        assert isinstance(finding.measured, dict)
        return finding.measured["organizations"]

    def test_the_organizations_of_a_1_mb_page(self) -> None:
        orgs = [{"@type": "School", "@id": f"/{i}"} for i in range(35_000)]
        self.fast(lambda: self.assertEqual(self._organizations([orgs]), 35_000))

    def test_control_the_same_organization_twice_counts_once(self) -> None:
        by_id = {"@type": "School", "@id": "/a", "name": "Uno"}
        by_name = {"@type": "School", "name": "Colegio Ejemplo"}
        self.assertEqual(self._organizations([[by_id, by_name], [{**by_id, "name": "Dos"}, {**by_name, "name": "colegio ejemplo"}]]), 2)

    def test_control_each_organization_without_a_name_counts(self) -> None:
        nameless = {"@type": "School", "telephone": "1"}
        self.assertEqual(self._organizations([[nameless, nameless], [nameless]]), 3)


class EvidenceMaskTimeTest(_CostTest):
    """The mask runs over every page, feed and sitemap that is stored."""

    def test_forty_thousand_author_tags_without_an_end(self) -> None:
        for tag in ("<author ", "<dc:creator "):
            with self.subTest(tag=tag):
                self.fast(lambda: mask_personal_data(tag * 40_000))

    def test_control_the_name_in_an_author_tag_is_masked(self) -> None:
        for tag in ("<author>", '<author x="<">', "<dc:creator\n>"):
            with self.subTest(tag=tag):
                end = "</author>" if "author" in tag else "</dc:creator>"
                self.assertEqual(mask_personal_data(f"{tag}Ana Ruiz{end}<b>"), f"{tag}[autor]{end}<b>")


class PageStructureCostTest(_CostTest):
    """Two parts of the site's own text that the reader used to multiply by each other."""

    limit_seconds = 4.0

    def test_links_inside_many_open_elements(self) -> None:
        html = "<div class=x>" * 4_000 + "<a href=/></a>" * 6_000
        self.fast(lambda: extract_page(html, HOME))

    def test_links_inside_many_open_elements_without_a_class(self) -> None:
        html = "<div>" * 15_000 + "<a href=/></a>" * 10_000
        self.fast(lambda: extract_page(html, HOME))

    def test_end_tags_without_a_start(self) -> None:
        html = "<div>" * 12_000 + "</b>" * 15_000
        self.fast(lambda: extract_page(html, HOME))

    def test_the_memory_of_links_under_a_long_base(self) -> None:
        html = f'<base href="/{"a" * 30_000}/">' + "".join(f"<a href={i}>" for i in range(2_000))
        for read in (extract_page, discover_links):
            with self.subTest(read=read.__name__):
                self.small(lambda: read(html, HOME), f"{len(html)} bytes of page")

    def test_the_memory_of_data_attributes_under_a_long_class(self) -> None:
        html = f'<div class="a {"b" * 40_000}" ' + " ".join(f"data-tel{i}=1" for i in range(2_500)) + ">"
        self.small(lambda: extract_page(html, HOME), f"{len(html)} bytes of page")

    def test_many_links_against_many_robots_rules(self) -> None:
        rules = "".join(f"Disallow: /a{i}\n" for i in range(4_000))
        robots = parse_robots(f"User-agent: *\n{rules}")
        links = discover_links("".join(f"<a href=/b{i}>x</a>" for i in range(2_000)), HOME)
        self.fast(lambda: select_link_checks(links, "colegio.test", robots))

    def test_the_inner_page_among_many_links_and_wildcard_rules(self) -> None:
        robots = parse_robots("User-agent: *\n" + "".join(f"Disallow: *z{i}\n" for i in range(300)) + "Disallow: /b\n")
        links = discover_links("".join(f"<a href=/b{i}>x</a>" for i in range(16_000)), HOME)
        self.fast(lambda: select_interna(links, "colegio.test", robots))

    def test_many_texts_and_many_mailto_domains(self) -> None:
        for each in ("<a href=/>{}</a>", "<a href=mailto:info@c{}.test>x</a>"):
            with self.subTest(each=each):
                html = "".join(each.format(i) for i in range(30_000))
                self.fast(lambda: discover_links(html, HOME))

    def test_a_host_name_longer_than_any_dns_name(self) -> None:
        host = "".join(chr(0x4E00 + i) for i in range(6_000))
        links = discover_links(f"<a href=//{host}/>x</a>", HOME)
        self.fast(lambda: select_link_checks(links, "colegio.test", None))


class SiteLinkLimitTest(unittest.TestCase):
    """README: "of the links to the site itself the first 1,000"."""

    def _links(self, before: int):  # type: ignore[no-untyped-def]
        """A page with ``before`` links that robots.txt closes, twice as many to other sites, and then one good link."""
        closed = "".join(f'<a href="/no/{i}"></a><a href="https://a{i}.test/"></a><a href="https://b{i}.test/"></a>' for i in range(before))
        return discover_links(f'{closed}<a href="/contacto/">Contacto</a>', HOME), parse_robots("User-agent: *\nDisallow: /no/\n")

    def test_the_link_number_1000_of_the_site_is_read(self) -> None:
        links, robots = self._links(999)
        self.assertEqual(select_link_checks(links, "colegio.test", robots).selected, [f"{BASE}/contacto/"])
        self.assertEqual(select_interna(links, "colegio.test", robots), f"{BASE}/contacto/")

    def test_the_link_number_1001_of_the_site_is_not(self) -> None:
        links, robots = self._links(1_000)
        self.assertEqual(select_link_checks(links, "colegio.test", robots).selected, [])
        self.assertIsNone(select_interna(links, "colegio.test", robots))


class SameAnswersTest(unittest.TestCase):
    """The answers on ordinary input, which the bounded readers keep."""

    def test_the_patterns(self) -> None:
        page = extract_page("<footer>© (c) Copyright 2019 - 2026 Colegio</footer>", HOME)
        self.assertEqual(content._footer_year(page), 2026)
        for header in ('text/html; charset = "utf-8"', "text/html;charset=utf-8", "text/html; charset=' utf-8"):
            match = httpclient._CHARSET_RE.search(header)
            self.assertEqual(match.group(1) if match else None, "utf-8", header)
        self.assertEqual(parse_link_header('<https://a.test/>; rel="canonical"'), [("https://a.test/", {"rel": "canonical"})])
        for tag in ('<meta name="generator" content="WordPress 6.4.2">', '<meta content="WordPress 6.4.2" name="generator">'):
            found = [m.group(1) for rx in collect._WP_GENERATOR_RES if (m := rx.search(tag))]
            self.assertEqual(found, ["6.4.2"], tag)
        asset = "https://a.test/wp-includes/css/dist/block-library/style.min.css?ver=6.4.2"
        self.assertEqual(wpapi.core_version_from_assets([asset]), "6.4.2")
        self.assertTrue(gate._is_full_size({"height": " 100 % ", "width": "100"}))
        self.assertFalse(gate._is_full_size({"height": "100 x", "width": "100"}))
        pairs = a11y._VIEWPORT_PAIR_RE.findall("width=device-width, initial-scale = 1")
        self.assertEqual(pairs, [("width", "device-width"), ("initial-scale", "1")])
        self.assertTrue(security._ANY_VERSION_RE.search("Foo 12.34"))
        self.assertIsNone(security._ANY_VERSION_RE.search("Foo 12. 34"))

    def test_every_address_is_still_taken_out_of_quoted_text(self) -> None:
        for address in ("https://evil.test/x", "a+b.c-d://evil.test", "1.http://evil.test", "www.evil.test", "x-y.www.evil.test"):
            with self.subTest(address=address):
                self.assertNotIn("evil", fmt.sanitize_site_text(f"ver {address} hoy", 80))
        self.assertEqual(fmt.sanitize_site_text("Sala a.m. - 1.5 km: nivel", 80), "Sala a.m. - 1.5 km: nivel")

    def test_the_container_of_a_link_and_its_base(self) -> None:
        page = extract_page('<base href="/sub/"><div class="footer-social"><p id=w><a class=b href="x">t</a></p></div>', HOME)
        self.assertEqual(set(page.anchors[0].classes_ids), {"b", "w", "footer-social"})
        self.assertEqual(page.anchors[0].url, f"{BASE}/sub/x")
        self.assertFalse(page.anchors[0].lang_hint)
        page = extract_page('<ul class="wpml-ls"><li><a href="/en/">EN</a></li></ul><a href="/x">x</a>', HOME)
        self.assertEqual([a.lang_hint for a in page.anchors], [True, False])

    def test_a_page_with_ten_thousand_links_keeps_them_all(self) -> None:
        html = "".join(f'<a href="/seccion/pagina-{i}.html">x</a>' for i in range(10_000))
        self.assertEqual(len(discover_links(html, HOME).anchors), 10_000)
        self.assertEqual(sum(a.url is not None for a in extract_page(html, HOME).anchors), 10_000)

    def test_the_robots_rules(self) -> None:
        text = "User-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /*.pdf$\nDisallow: /%7Ex\nDisallow: c\nDisallow: /e\nAllow: /e\n"
        robots = parse_robots(text)
        expected = {
            "/": True, "/a": False, "/a/c": False, "/a/b/c": True, "/d.pdf": False, "/d.pdf?x": True,
            "/~x": False, "/c/d": False, "/e/f": True, "/a/b.pdf": False,
        }
        self.assertEqual({p: is_allowed(robots, p, "*") for p in expected}, expected)


if __name__ == "__main__":
    unittest.main()
