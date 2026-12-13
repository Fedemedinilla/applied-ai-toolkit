"""Security audit 2026-12 (sec-sitecheck-05): fec0::/10 counts as a public address.

httpclient.public_address promises "never loopback, private, CGNAT, link-local,
ULA or reserved", and the pinned connection (og:image, the site, the control,
the RDAP hop) connects only to addresses it accepts. fec0::/10 is IPv6
site-local, the private range before ULA (RFC 3513; deprecated by RFC 3879,
still configured on old networks). Python's ipaddress does not list it as
private, so is_global is True and the tool connects to it.
"""

from __future__ import annotations

import unittest
from unittest import mock

import support  # noqa: F401
from support import SleepRecorder

from sitecheck.challenge import ChallengeDetector, Expect
from sitecheck.credentials import Redactor
from sitecheck.endpoints import Endpoints
from sitecheck.httpclient import ClientConfig, HttpClient, public_address
from sitecheck.requestlog import RequestLog
from sitecheck.scope import Purpose, ScopeGuard


class SiteLocalAddressTest(unittest.TestCase):
    def test_site_local_is_not_public(self) -> None:
        for ip in ("fec0::1", "fec0:0:0:ffff::1", "feff:ffff::1"):
            with self.subTest(ip=ip):
                self.assertFalse(public_address(ip))

    def test_control_global_unicast_stays_public(self) -> None:
        self.assertTrue(public_address("2606:4700:4700::1111"))
        self.assertFalse(public_address("fd00::1"))  # ULA, the range that replaced site-local

    def test_an_og_image_name_resolving_to_site_local_is_never_connected(self) -> None:
        guard = ScopeGuard("colegio-ejemplo.com.ar", "https://www.colegio-ejemplo.com.ar/", Endpoints())
        guard.set_canonical("https://www.colegio-ejemplo.com.ar/")
        self.assertTrue(guard.admit_og_image("https://cdn.example.com/a.png"))
        tried: list[str] = []

        def fake_connect(address, timeout=None, source_address=None):  # type: ignore[no-untyped-def]
            tried.append(address[0])
            raise ConnectionRefusedError("refused in the test")

        client = HttpClient(
            guard, RequestLog(None, Redactor([])), ChallengeDetector(), Redactor([]),
            ClientConfig(pace_seconds=0, pace_jitter=0), sleeper=SleepRecorder(), resolver=lambda host, port: ["fec0::1"],
        )
        with mock.patch("sitecheck.httpclient.socket.create_connection", fake_connect):
            resp = client.fetch("https://cdn.example.com/a.png", purpose=Purpose.OG_IMAGE, expect=Expect.IMAGE)
        self.assertEqual(tried, [])
        self.assertEqual(resp.error, "blocked-address")


if __name__ == "__main__":
    unittest.main()
