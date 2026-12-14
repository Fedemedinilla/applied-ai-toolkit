"""Security audit 2026-12 (sec-sitecheck-06, second pass): a link label that ends with an escaped bracket.

The first pass flags any line that ends a link reference label begun on an
earlier line ("bar]: url"), but only when that line holds no "[" at all.
CommonMark lets a label hold an escaped bracket ("\\["), so a closing line like
``b\\[ar]: https://evil.test/`` still defines the label, and a later
``[foo b\\[ar]`` in the text becomes a link to that address (micromark renders
``<a href="https://evil.test/">foo b[ar</a>``). It cannot become an image,
because "![" stays flagged.
"""

from __future__ import annotations

import unittest

import support  # noqa: F401

from sitecheck.textlint import lint_text

ESCAPED_LABELS = (
    "[foo\nb\\[ar]: https://evil.test/\n\nVer [foo b\\[ar].",
    "[foo\n\\[x]: https://evil.test/p.png\n\nVer [foo \\[x] aca.",
    "> [foo\n> b\\[ar]: https://evil.test/\n\nVer [foo b\\[ar].",
)


def _rules(text: str) -> list[str]:
    return [i.rule for i in lint_text(text, name="report.md")]


class EscapedBracketLabelTest(unittest.TestCase):
    def test_a_label_closed_after_an_escaped_bracket_is_flagged(self) -> None:
        for text in ESCAPED_LABELS:
            with self.subTest(text=text):
                self.assertIn("enlace-o-etiqueta", _rules(text))

    def test_control_the_placeholders_stay_allowed(self) -> None:
        self.assertNotIn("enlace-o-etiqueta", _rules("Ver [enlace] y [correo]."))
        self.assertNotIn("enlace-o-etiqueta", _rules("Escribir a [correo]: la dirección no se muestra."))


if __name__ == "__main__":
    unittest.main()
