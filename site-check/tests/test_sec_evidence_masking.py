"""Security audit 2026-12 (sec-sitecheck-03): personal data the evidence masking does not see.

README, "Passive only, and why": "Personal data is not collected." artifacts.py
masks e-mail addresses "also mailto:, %40 and &#64;" and phone numbers in every
stored HTML, XML and text file. Two common shapes pass unmasked into
evidence/home.html, although the tool itself reads them as addresses:

* an address written with HTML character references beyond "@", as WordPress
  e-mail encoder plugins print it (every "@" and "." encoded, most letters too),
  or with the named reference &commat;;
* every address and phone number of a page served in UTF-16: the masking reads
  the bytes as UTF-8, else latin-1, and never as the charset the page declares.
"""

from __future__ import annotations

import html
import unittest

import support  # noqa: F401
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario

from sitecheck.artifacts import mask_personal_data

BASE = "https://www.colegio.test"
PERSON = "juana.titular@gmail.com"
PHONE = "11 5555-1234"


def _entities(text: str) -> str:
    return "".join(f"&#{ord(ch)};" for ch in text)


def _home_with(extra: str, *, encoding: str = "utf-8"):  # type: ignore[no-untyped-def]
    sc = school_scenario()
    home = sc.routes[f"{BASE}/"]
    text = home.body.decode("utf-8").replace("</main>", f"<p>Preceptora: {extra}</p></main>")
    if encoding != "utf-8":
        text = text.replace("charset=utf-8", f"charset={encoding}")
        home.headers = [(k, v.replace("UTF-8", encoding.upper())) for k, v in home.headers]
    home.body = text.encode(encoding)
    return sc


class EntityEncodedAddressTest(unittest.TestCase):
    def test_an_address_written_with_character_references_is_masked(self) -> None:
        for written in (_entities(PERSON), "juana.titular&commat;gmail.com", "juana.titular&#64;gmail&#46;com"):
            with self.subTest(written=written):
                shown = html.unescape(mask_personal_data(f"<p>Escribir a {written}</p>"))
                self.assertNotIn(PERSON, shown)

    def test_control_plain_and_at_reference_are_masked(self) -> None:
        for written in (PERSON, "juana.titular&#64;gmail.com", "juana.titular%40gmail.com"):
            with self.subTest(written=written):
                self.assertNotIn(PERSON, html.unescape(mask_personal_data(written)))

    def test_e2e_the_home_evidence_keeps_no_entity_encoded_address(self) -> None:
        r = run_e2e(_home_with(f'<a href="{_entities("mailto:" + PERSON)}">{_entities(PERSON)}</a>'), default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        self.assertNotIn(PERSON, html.unescape(r.evidence["home.html"].decode("utf-8")))


class Utf16PageTest(unittest.TestCase):
    def test_e2e_a_utf16_home_keeps_no_address_or_phone_in_the_evidence(self) -> None:
        r = run_e2e(_home_with(f"{PERSON}, celular {PHONE}", encoding="utf-16"), default_apis())
        self.assertEqual(r.code, 0, r.err[-300:])
        stored = r.evidence["home.html"].decode("utf-16", "replace")
        self.assertIn("Colegio Ejemplo", stored, "the evidence is the page")
        self.assertNotIn(PERSON, stored)
        self.assertNotIn(PHONE, stored)

    def test_control_the_same_home_in_utf8_is_masked(self) -> None:
        r = run_e2e(_home_with(f"{PERSON}, celular {PHONE}"), default_apis())
        stored = r.evidence["home.html"].decode("utf-8")
        self.assertNotIn(PERSON, stored)
        self.assertNotIn(PHONE, stored)


if __name__ == "__main__":
    unittest.main()
