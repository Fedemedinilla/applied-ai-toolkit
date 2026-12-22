"""What a run keeps of the people on a page, and what --compare prints of a run someone else sent.

README, "Passive only, and why": "Personal data is not collected." The stored pages are masked
for that, and a page can write one address, one phone or one user name in several ways. The
ones here are what WordPress and its plugins print, and what a page in Spanish carries.
"""

from __future__ import annotations

import io
import json
import unittest
from pathlib import Path
from typing import Any

import support  # noqa: F401
from fixhelp import run_e2e
from sitefixtures import default_apis, school_scenario
from support import temp_dir

from sitecheck.artifacts import mask_personal_data
from sitecheck.compare import run_compare
from sitecheck.exitcodes import ExitCode

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"


class PersonalDataShapesTest(unittest.TestCase):
    def _masked(self, cases: dict[str, str]) -> None:
        for written, expected in cases.items():
            with self.subTest(written=written):
                self.assertEqual(mask_personal_data(written), expected)

    def test_addresses_with_accents(self) -> None:
        self._masked(
            {
                "Escribir a jos\u00e9@colegio.test hoy": "Escribir a [correo] hoy",
                "<b>juan.p\u00e9rez@colegio.test</b>": "<b>[correo]</b>",
                "juan.pe\u0301rez@colegio.test": "[correo]",
                "mailto:juan@colegio\u00f1.test": "mailto:[correo]",
                "jos&eacute;@colegio.test, jos&#233;@colegio.test": "[correo], [correo]",
            }
        )

    def test_addresses_inside_inline_json(self) -> None:
        self._masked(
            {
                '{"mail":"juan.perez\\u0040colegio.test"}': '{"mail":"[correo]"}',
                '{"mail":"jos\\u00e9@colegio.test"}': '{"mail":"[correo]"}',
            }
        )

    def test_phones_in_links(self) -> None:
        self._masked(
            {
                "tel:%2B5491145678901": "tel:[numero]",
                "https://wa.me/%2B5491145678901": "https://wa.me/[numero]",
                '"https:\\/\\/wa.me\\/5491145678901"': '"https:\\/\\/wa.me\\/[numero]"',
                "whatsapp://send?phone=%2B5491145678901&text=Hola": "whatsapp://send?phone=[numero]&text=Hola",
                "/send?a=1&#038;phone=%2B5491145678901": "/send?a=1&#038;phone=[numero]",
                "sms:5491145678901": "sms:[numero]",
                "callto:5491145678901": "callto:[numero]",
            }
        )

    def test_phones_in_text_with_the_spaces_and_dashes_of_an_editor(self) -> None:
        self._masked(
            {
                "Tel. 11&nbsp;4567&nbsp;8901.": "Tel. [numero].",
                "Tel. 11\u00a04567\u00a08901.": "Tel. [numero].",
                "Tel. 11 4567 &#8211; 8901.": "Tel. [numero].",
                "+54\u20119\u201111\u20114567\u20118901": "[numero]",
                "(011) 4567\u20138901": "[numero]",
            }
        )

    def test_user_names_in_paths_and_queries(self) -> None:
        self._masked(
            {
                '"link":"https:\\/\\/www.colegio.test\\/author\\/juan-perez\\/"': '"link":"https:\\/\\/www.colegio.test\\/author\\/[usuario]\\/"',
                "/?author_name=juan-perez": "/?author_name=[usuario]",
                "/?a=1&#038;author=juan-perez": "/?a=1&#038;author=[usuario]",
            }
        )

    def test_user_names_with_letters_that_json_escapes(self) -> None:
        self._masked(
            {
                '"https:\\/\\/a.test\\/author\\/\\u00e1lvaro\\/"': '"https:\\/\\/a.test\\/author\\/[usuario]\\/"',
                "/author/jos\\u00e9-perez/": "/author/[usuario]/",
                "/?author=Jos\\u00e9": "/?author=[usuario]",
                "/?author_name=jos\\u00e9-perez\\n": "/?author_name=[usuario]\\n",
            }
        )

    def test_control_what_is_no_personal_data_stays(self) -> None:
        for text in (
            "\u00a9 2019\u20132026 Colegio",
            "Ciclo 2025&nbsp;&#8211;&nbsp;2026",
            "del 14/10/2026 al 2026\u201112\u201101",
            "127.0.1.102 y 10.0.0.1",
            "a las 10:30 \u2013 12:30, 1.250 alumnos",
            "\u8054\u7cfb @colegio",
            "https://www.colegio.test/autor/obra-completa/",
        ):
            with self.subTest(text=text):
                self.assertEqual(mask_personal_data(text), text)

    def test_the_stored_home_of_a_run_keeps_none_of_them(self) -> None:
        sc = school_scenario()
        home = sc.routes["https://www.colegio.test/"]
        added = (
            "<p>Preceptora: jos&eacute;.ruiz@correo.test, celular 11&nbsp;5555&nbsp;1234</p>"
            '<script>var w={"url":"https:\\/\\/wa.me\\/5491155551234","autor":"https:\\/\\/www.colegio.test\\/author\\/jose-ruiz\\/"}</script></main>'
        )
        home.body = home.body.replace(b"</main>", added.encode(), 1)
        r = run_e2e(sc, default_apis())
        stored = r.evidence["home.html"].decode("utf-8")
        self.assertIn("Preceptora: [correo], celular [numero]", stored)
        for person in ("ruiz", "5555", "jose-"):
            self.assertNotIn(person, stored)


class CompareConsoleTest(unittest.TestCase):
    """A run.json can come from someone else. Its text must not drive the terminal that reads it."""

    TERMINAL = "\x1b]0;otro titulo\x07\x1b[2J\x9b2J"

    def _compare(self, **changes: Any) -> tuple[int, str]:
        out = io.StringIO()
        with temp_dir() as root:
            folders = []
            for name, source in (("before", EXAMPLES), ("after", EXAMPLES / "after")):
                run = json.loads((source / "run.json").read_text(encoding="utf-8"))
                run["meta"]["domain"] += changes.get("domain", "")
                if "code" in changes:
                    run["checks"], run["output"]["code"] = [], changes["code"]
                (root / name).mkdir()
                (root / name / "run.json").write_text(json.dumps(run), encoding="utf-8")
                folders.append(root / name)
            code = run_compare(folders[0], folders[1], stdout=out, stderr=out)
        return int(code), out.getvalue()

    def _assert_plain(self, printed: str) -> None:
        self.assertNotRegex(printed, "[\x00-\x08\x0b-\x1f\x7f-\x9f]")

    def test_the_domain_of_the_run_is_printed_without_control_characters(self) -> None:
        _, printed = self._compare(domain=self.TERMINAL)
        self.assertIn("site-check compare", printed)
        self._assert_plain(printed)

    def test_the_reason_a_run_cannot_be_compared_is_printed_without_them(self) -> None:
        code, printed = self._compare(code=self.TERMINAL)
        self.assertEqual(code, ExitCode.NOT_COMPARABLE)
        self._assert_plain(printed)

    def test_the_text_the_control_quotes_is_printed_without_them(self) -> None:
        code, printed = self._compare(domain=self.TERMINAL + " \u2014 x")
        self.assertEqual(code, ExitCode.TEXT_CONTROL)
        self.assertIn("Text control: ", printed)
        self._assert_plain(printed)

    def test_control_an_ordinary_comparison_prints_the_same_lines(self) -> None:
        code, printed = self._compare()
        self.assertEqual(code, 0)
        self.assertEqual(printed.splitlines()[0], "site-check compare colegio.test: exit 0.")


if __name__ == "__main__":
    unittest.main()
