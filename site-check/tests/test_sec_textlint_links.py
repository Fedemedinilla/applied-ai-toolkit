"""Security audit 2026-12 (sec-sitecheck-06): Markdown images the text control does not see.

textlint.py promises that "text taken from the site can never turn into a link
or a tracking pixel in whatever renders the report"; LINK_OR_TAG_RE matches
``[text](...)`` with no "]" inside the text. CommonMark also accepts balanced
brackets inside the text (``![a [b] c](url)``) and reference images
(``![x][r]`` with a ``[r]: url`` definition, which may open a list item). A live
run never produces them, because fmt.sanitize_site_text turns brackets into
parentheses; --rerender and --compare take the sentences from a stored
run.json, and there the text control is the only check.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import support  # noqa: F401
from support import read_run, run_cli, temp_dir

from sitecheck.textlint import lint_text

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"
PIXEL = "![logo [oficial]](https://evil.test/p.png)"


def _rules(text: str) -> list[str]:
    return [i.rule for i in lint_text(text, name="report.md")]


class TextControlLinkFormsTest(unittest.TestCase):
    def test_an_image_with_brackets_in_its_text_is_flagged(self) -> None:
        self.assertIn("enlace-o-etiqueta", _rules(f"Ver {PIXEL}"))
        self.assertIn("enlace-o-etiqueta", _rules("Ver [la [nueva] web](https://evil.test/)"))

    def test_a_reference_image_and_its_definition_are_flagged(self) -> None:
        self.assertIn("enlace-o-etiqueta", _rules("1. [r]: https://evil.test/p.png"))
        self.assertIn("enlace-o-etiqueta", _rules("| a | ![x][r] |"))

    def test_control_a_plain_image_is_flagged(self) -> None:
        self.assertIn("enlace-o-etiqueta", _rules("Ver ![x](https://evil.test/p.png)"))

    def test_e2e_rerender_of_an_edited_run_fails_the_text_control(self) -> None:
        document = json.loads((EXAMPLES / "run.json").read_text(encoding="utf-8"))
        failed = next(c for c in document["checks"] if c["state"] == "fail")
        failed["sentence"]["found"] = f"{failed['sentence']['found']} {PIXEL}"
        with temp_dir() as root:
            folder = root / "run"
            folder.mkdir()
            path = folder / "run.json"
            path.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
            code, _, err = run_cli(["--rerender", str(path)])
            report = (folder / "report.md").read_text(encoding="utf-8")
            self.assertIn(PIXEL, report, "the precondition: the image reached the report")
            self.assertEqual(code, 4, err[-300:])
            self.assertTrue(read_run(folder / "run.json")["salida"]["control_texto"])


if __name__ == "__main__":
    unittest.main()
