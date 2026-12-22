"""Holds what the README says the command line refuses: a pause or a PageSpeed run count outside
its range, a colour override without a reason, --omit on a sign of compromise, and --compare on a
run whose home did not answer.
"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import unittest

import support  # noqa: F401
from fakeapis import FakeApis
from fakesite import FakeSite
from sitecheck.cli import parse_args
from sitefixtures import default_apis, school_scenario
from support import PACKAGE_ROOT, patched_env, run_cli, temp_dir

HOME = "https://www.example.org/"


class OptionLimitsTest(unittest.TestCase):
    def test_pause_and_psi_runs_keep_their_limits_and_refuse_one_step_past(self) -> None:
        with patched_env(SITE_CHECK_CONTROL_DOMAIN="control.example"):
            self.assertEqual(parse_args([HOME, "--pause", "3"]).pace_seconds, 3.0)
            self.assertEqual(parse_args([HOME, "--pause", "60"]).pace_seconds, 60.0)
            self.assertEqual(parse_args([HOME, "--psi-runs", "1"]).psi_runs, 1)
            self.assertEqual(parse_args([HOME, "--psi-runs", "5"]).psi_runs, 5)
            for option, value in (("--pause", "2.9"), ("--pause", "60.1"), ("--psi-runs", "0"), ("--psi-runs", "6")):
                with self.subTest(option=option, value=value):
                    err = io.StringIO()
                    with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as caught:
                        parse_args([HOME, option, value])
                    self.assertEqual(caught.exception.code, 2)
                    self.assertIn(f"{option} must be between", err.getvalue())


class OverrideReasonTest(unittest.TestCase):
    def test_an_empty_reason_is_exit_2(self) -> None:
        with temp_dir() as tmp:
            run = tmp / "run.json"
            shutil.copyfile(PACKAGE_ROOT / "examples" / "run.json", run)
            overrides = tmp / "overrides.json"
            for reason in ("", "   "):
                overrides.write_text(json.dumps({"EXT-09": {"colour": "blue", "reason": reason}}), encoding="utf-8")
                with self.subTest(reason=reason):
                    code, _, err = run_cli(["--rerender", str(run), "--overrides", str(overrides)])
                    self.assertEqual(code, 2, err)
                    self.assertIn("reason", err)


class OmitCompromiseTest(unittest.TestCase):
    def test_a_sign_of_compromise_stays_in_the_report_even_when_it_is_not_red(self) -> None:
        with temp_dir() as tmp:
            with FakeSite(school_scenario()) as site, FakeApis(default_apis(dbl_codes=["127.0.1.4"])) as apis:
                with patched_env(SITE_CHECK_TEST_API_KEY=support.TEST_KEY):
                    code, _, err = run_cli(
                        ["https://www.colegio.test/", "--kind", "colegio", "--out", str(tmp),
                         "--test-loopback", site.loopback, "--test-services", apis.base]
                    )
            self.assertEqual(code, 30, err[-300:])
            (run,) = tmp.glob("*/*/run.json")
            overrides = tmp / "overrides.json"
            overrides.write_text(json.dumps({"EXT-23": {"colour": "yellow", "reason": "on its way out"}}), encoding="utf-8")
            code, _, err = run_cli(["--rerender", str(run), "--overrides", str(overrides), "--omit", "EXT-23=handled"])
            self.assertEqual(code, 2, err)
            self.assertIn("sign of compromise", err)


class CompareHomeDownTest(unittest.TestCase):
    def test_a_run_whose_home_did_not_answer_is_refused(self) -> None:
        with temp_dir() as tmp:
            for folder, source in (("before", "examples/run.json"), ("after", "examples/after/run.json")):
                (tmp / folder).mkdir()
                shutil.copyfile(PACKAGE_ROOT / source, tmp / folder / "run.json")
            run = json.loads((tmp / "after" / "run.json").read_text(encoding="utf-8"))
            run["meta"]["home_unreachable"] = True
            (tmp / "after" / "run.json").write_text(json.dumps(run), encoding="utf-8")
            code, out, err = run_cli(["--compare", str(tmp / "before"), str(tmp / "after")])
            self.assertEqual(code, 5, out + err)
            self.assertIn("home did not answer in the AFTER run", out + err)
            self.assertFalse((tmp / "after" / "comparison.md").exists())


if __name__ == "__main__":
    unittest.main()
