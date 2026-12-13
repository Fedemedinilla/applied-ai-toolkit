"""Security audit 2026-12 (sec-sitecheck-07): the work of decoding grows with the number of codings.

decode_body undoes every coding a Content-Encoding header lists, each capped at
``max_bytes`` of output, but the number of codings has no limit. A header line
may carry about 13,000 "gzip" tokens (http.client reads lines up to 64 KiB), and
a body of stored gzip members nested that many times makes every layer as large
as the body: the work is layers times body size, with no deadline (the total
deadline only covers socket reads). Measured on this machine: 2,000 layers
around 2.5 MB of random bytes (a 2.96 MB body) took 3.87 s to decode.
"""

from __future__ import annotations

import gzip
import unittest
import zlib
from unittest import mock

import support  # noqa: F401

from sitecheck import httpclient
from sitecheck.httpclient import MAX_HTML_BYTES, decode_body


class _CountingDecompressor:
    fed = 0

    def __init__(self, *args: int) -> None:
        self._d = _REAL(*args)

    def decompress(self, data: bytes, max_length: int = 0) -> bytes:
        _CountingDecompressor.fed += len(data)
        return self._d.decompress(data, max_length)

    @property
    def eof(self) -> bool:
        return self._d.eof

    @property
    def unused_data(self) -> bytes:
        return self._d.unused_data


_REAL = zlib.decompressobj


def _nested(payload: bytes, layers: int) -> bytes:
    data = payload
    for _ in range(layers):
        data = gzip.compress(data, compresslevel=0, mtime=0)
    return data


class CodingChainTest(unittest.TestCase):
    def test_decoding_work_is_bounded_by_the_bytes_received(self) -> None:
        layers = 1000
        body = _nested(bytes(range(256)) * 400, layers)  # 100 KiB inside 1,000 stored gzip members
        _CountingDecompressor.fed = 0
        with mock.patch.object(httpclient.zlib, "decompressobj", _CountingDecompressor):
            decoded, undecodable, _ = decode_body(body, ", ".join(["gzip"] * layers), MAX_HTML_BYTES)
        self.assertLessEqual(_CountingDecompressor.fed, 4 * len(body), "decoding read more than four times the body")

    def test_control_one_gzip_layer_reads_the_body_once(self) -> None:
        body = gzip.compress(b"<html>" + b"x" * 100_000 + b"</html>")
        _CountingDecompressor.fed = 0
        with mock.patch.object(httpclient.zlib, "decompressobj", _CountingDecompressor):
            decoded, undecodable, cut = decode_body(body, "gzip", MAX_HTML_BYTES)
        self.assertEqual((undecodable, cut, len(decoded)), (None, False, 100_013))
        self.assertLessEqual(_CountingDecompressor.fed, 4 * len(body))


if __name__ == "__main__":
    unittest.main()
