"""Evidence files: ``<out>/<D>/<date>/evidence/``.

"A green without evidence does not exist." Every measurement that a
state relies on is written here as soon as it is obtained, and the store
remembers which names were written successfully; the evidence gate (gate.py)
downgrades to NO_VERIFICADO any green whose files are missing.

Every write passes through the Redactor (the PSI JSON never contains the key;
this is the second line of defence). RDAP JSON is stored without entities
(rdap.scrub_rdap does that before put_json). Names are flat file names; no
subdirectories, no path separators.

Personal data: the
evidence keeps what was measured, not the people on the page. Before writing,
every HTML, XML and text file, and every string of a JSON file, is masked with
mask_personal_data: e-mail addresses (also mailto:, %40, accented letters, HTML
character references such as &#64;, &commat; or a fully encoded address, and
JSON escapes such as \\u0040) become "[correo]", phone-like numbers of 8 or more
digits (also tel:, sms:, wa.me/ and phone=, and with &nbsp; or a dash between
the digits) become "[numero]", user names in /author/<name>, ?author= and
?author_name= become "[usuario]", and the content of <dc:creator> and <author>
becomes "[autor]". The "\\/" of inline JSON reads as "/". Dates, year ranges and
version numbers are kept. A body that starts with a
UTF-16 byte order mark is read as UTF-16. A body whose charset is UTF-16 as
Response.text reads it (its Content-Type, else a <meta charset>) is masked both
as UTF-16 and as UTF-8, and the reading that masks more values is kept; a tie
keeps UTF-8. Pages, robots.txt, the feed and the sitemaps pass their
Content-Type; a gunzipped sitemap passes none, because the tool reads it as
UTF-8. A UTF-16 reading keeps a lone surrogate and an odd last byte as they
came. Any other body is read as UTF-8, else latin-1. Names written in free text
("Directora: María Gómez") cannot be told apart from any other words and stay.
The original is never lost for integrity: requests.log keeps the SHA-256
prefix of every body as received, and ``tapado.json`` lists, per masked
file, the full SHA-256 of the original and how many values were masked.
"""

from __future__ import annotations

import bisect
import hashlib
import html.entities
import json
import re
import string
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from .httpclient import charset_of

if TYPE_CHECKING:
    from .credentials import Redactor

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,80}$")

# Fixed artifact names used across modules (checks cite them in Finding.evidence).
HOME_HTML = "home.html"
HOME_HEADERS = "headers-home.txt"
HOME_RELOAD_HEADERS = "headers-home-{n}.txt"  # n = 2, 3
INTERNA_HTML = "interna.html"
INTERNA_HEADERS = "headers-interna.txt"
FORM_HTML = "formulario.html"
VARIANTS = "variantes.json"  # EXT-17 chains
TTFB = "ttfb.json"  # EXT-20 samples, site and control
ROBOTS = "robots.txt"
SITEMAP = "sitemap.xml"
SITEMAP_CHILD = "sitemap-hijo.xml"
FEED = "feed.xml"
OG_IMAGE = "og-image.json"  # status, type, size, pixel size (not the bytes)
HREFLANG = "hreflang.json"
LINKS = "enlaces.json"  # VIS-09 survey
PSI_MOBILE = "psi-mobile-{n}.json"  # n = 1..runs
PSI_DESKTOP = "psi-desktop.json"
CRUX = "crux.json"
DNS = "dns.json"
MAIL_DOMAINS = "dominios-correo.json"  # VIS-21: MX, then A/AAAA, of the mailto: domains (never an address)
RDAP = "rdap.json"
DBL = "dbl.json"
TLS = "tls.json"
WP_STABLE = "wp-stable-check.json"  # only the relevant entries, not the whole list
OBSERVATORY = "observatory.json"
SCOPE = "alcance.json"  # ScopeGuard.describe
MASKED = "tapado.json"  # what mask_personal_data replaced, per file

# Names owned by other writers in the same folder; the store never writes them.
RESERVED_NAMES: frozenset[str] = frozenset({"requests.log"})


_MASK_EXTENSIONS: tuple[str, ...] = (".html", ".xml", ".txt")

# The lookbehind makes a match start only where a run of local-part characters
# starts: the leftmost match always starts there anyway, so the matches are the
# same, and a long run without "@" (a percent-encoded SVG in a data: URI) is
# scanned once instead of once per character (audit: 50 KiB took
# minutes). It runs over _email_view(text), where &#64; is already "@".
_LATIN = "A-Za-z0-9\u00c0-\u024f\u0300-\u036f"  # with the accented letters, also in two characters
_EMAIL_RE = re.compile(rf"(?<![{_LATIN}._%+-])[{_LATIN}._%+-]+(?:@|%40)[{_LATIN}-]+(?:\.[{_LATIN}-]+)+")
# An HTML character reference as a browser reads it: numeric (the ";" may be
# missing) or named. WordPress antispambot() writes an address as a random mix of
# &#N; and plain characters, with "@" always as &#64;. In the JSON of a script the same
# character is \u0040.
_CHARREF_RE = re.compile(r"&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?|&([A-Za-z][A-Za-z0-9]{1,31});|\\u([0-9a-fA-F]{4})")
_EMAIL_CHARS = frozenset(
    string.ascii_letters + string.digits + "._%+-@" + "".join(map(chr, [*range(0xC0, 0x250), *range(0x300, 0x370)]))
)
# &commat;, &period;, &lowbar;... : the named references that stand for one of them.
_NAMED_EMAIL_CHARS: dict[str, str] = {
    name[:-1]: ch for name, ch in html.entities.html5.items() if name.endswith(";") and ch in _EMAIL_CHARS
}
# Numbers inside a link: tel:, wa.me/, api.whatsapp.com/send?phone=, phone=. The "+" may be %2B.
_LINK_PHONE_RE = re.compile(
    r"((?:tel:|callto:|sms:|wa\.me\\?/|[?&](?:amp;|#0?38;)?phone=)\s*)((?:\+|%2B)?[\d\s().%20-]{8,40}\d)", re.IGNORECASE
)
# The no-break space and the dashes that an editor puts between digits (WordPress turns " - "
# into &#8211;), and what each one reads as.
_PHONE_SPACE = r"[\u00a0\u2009\u202f]|&nbsp;|&#160;"
_PHONE_DASH = r"[\u2010-\u2015]|&ndash;|&#8211;"
_PHONE_SEPARATOR_RE = re.compile(rf"({_PHONE_SPACE})|{_PHONE_DASH}")
# A phone written as text: digits with spaces, dots, dashes or parentheses.
_TEXT_PHONE_RE = re.compile(
    rf"(?<![\w/.:#=%&+-])\+?\(?\d(?:[\d \t.()-]|{_PHONE_SPACE}|{_PHONE_DASH}){{6,40}}\d(?![\w/])"
)
_YEAR_RANGE_RE = re.compile(r"(?:19|20)\d\d\s*[-/]\s*(?:19|20)\d\d")
_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}")
# In JSON a name can hold an escaped letter (\u00e9), and any other backslash ends it.
_AUTHOR_PATH_RE = re.compile(r"(/author\\?/)((?:[^/?#\"'\s<>\\]|\\u[0-9a-f]{4})+)", re.IGNORECASE)
_AUTHOR_QUERY_RE = re.compile(
    r"([?&](?:amp;|#0?38;)?author(?:_name)?=)((?:[^&#\"'\s<>\\]|\\u[0-9a-f]{4})+)", re.IGNORECASE
)
_PERSON_TAGS: tuple[str, ...] = ("dc:creator", "author")


# Inside one of these attributes the digits are geometry (SVG viewBox, path data,
# points...), never a phone number: masking them would only damage the evidence.
_GEOMETRY_ATTR_RE = re.compile(
    r"""\b(?:d|viewbox|points|transform|values|keytimes|keysplines|stroke-dasharray|data-points)\s*=\s*["'][^"'<>]*$""",
    re.IGNORECASE,
)


def _is_ipv4(text: str) -> bool:
    """A dotted-quad IPv4 address (each part 0 to 255): evidence such as a DBL answer, never a phone."""
    parts = text.split(".")
    return len(parts) == 4 and all(p.isdigit() and len(p) <= 3 and int(p) <= 255 for p in parts)


def _mask_text_phone(m: re.Match[str], counts: dict[str, int]) -> str:
    raw = m.group(0)
    plain = _PHONE_SEPARATOR_RE.sub(lambda s: " " if s.group(1) else "-", raw).strip()
    digits = sum(ch.isdigit() for ch in plain)
    if digits < 8 or _YEAR_RANGE_RE.fullmatch(plain) or _DATE_RE.fullmatch(plain):
        return raw
    if _is_ipv4(plain):
        return raw  # 127.0.1.102 in dbl.json is the EXT-23 evidence
    if _GEOMETRY_ATTR_RE.search(m.string[max(0, m.start() - 400) : m.start()]):
        return raw
    counts["numero"] = counts.get("numero", 0) + 1
    return "[numero]"


def _mask_tag_contents(text: str, tag: str, counts: dict[str, int]) -> str:
    """Replace the content of every <tag ...>...</tag> by "[autor]" (forward-only scan, linear)."""
    open_re = re.compile(rf"<{re.escape(tag)}(?=[\s>])", re.IGNORECASE)
    close_re = re.compile(rf"</{re.escape(tag)}\s*>", re.IGNORECASE)
    out: list[str] = []
    pos = 0
    while True:
        m = open_re.search(text, pos)
        if m is None:
            break
        end = text.find(">", m.end()) + 1
        if not end:  # no tag after this one ends either
            break
        c = close_re.search(text, end)
        if c is None:
            break
        out.append(text[pos:end])
        out.append("[autor]")
        counts["autor"] = counts.get("autor", 0) + 1
        pos = c.start()
    out.append(text[pos:])
    return "".join(out)


def _email_char(m: re.Match[str]) -> str | None:
    """The character a reference stands for, when it is one of _EMAIL_CHARS; else None."""
    hex_digits, dec_digits, name, escape = m.groups()
    if name is not None:
        return _NAMED_EMAIL_CHARS.get(name)
    digits = (hex_digits or escape or dec_digits).lstrip("0")
    if len(digits) > 3:  # every character of _EMAIL_CHARS is below 1000
        return None
    ch = chr(int(digits or "0", 10 if dec_digits is not None else 16))
    return ch if ch in _EMAIL_CHARS else None


def _email_view(text: str) -> tuple[str, list[int], list[int]]:
    """``text`` with every reference to an e-mail character decoded, and the offsets that map the view back.

    ``view_at[i]`` in the view is ``raw_at[i]`` in ``text``; between two anchors
    both advance together. A reference to any other character (&amp;, &lt;, &#58;)
    stays as written, so the view differs from ``text`` only where an address
    could be hidden. A JSON escape (\\u0040) is read as a reference too.
    """
    view_at, raw_at = [0], [0]
    if "&" not in text and "\\u" not in text:
        return text, view_at, raw_at
    parts: list[str] = []
    pos = size = 0
    for m in _CHARREF_RE.finditer(text):
        ch = _email_char(m)
        if ch is None:
            continue
        parts.append(text[pos : m.start()])
        size += m.start() - pos
        view_at.append(size)
        raw_at.append(m.start())
        parts.append(ch)
        size += 1
        view_at.append(size)
        raw_at.append(m.end())
        pos = m.end()
    parts.append(text[pos:])
    return "".join(parts), view_at, raw_at


def _mask_emails(text: str, counts: dict[str, int]) -> str:
    """Replace every address of ``text`` by "[correo]", found in _email_view(text), so encoded ones count too."""
    view, view_at, raw_at = _email_view(text)

    def raw(offset: int) -> int:
        i = bisect.bisect_right(view_at, offset) - 1
        return raw_at[i] + (offset - view_at[i])

    out: list[str] = []
    pos = 0
    for m in _EMAIL_RE.finditer(view):
        start, end = raw(m.start()), raw(m.end())
        out.append(text[pos:start])
        out.append("[correo]")
        counts["correo"] = counts.get("correo", 0) + 1
        pos = end
    if not out:
        return text
    out.append(text[pos:])
    return "".join(out)


def mask_personal_data(text: str, counts: dict[str, int] | None = None) -> str:
    """``text`` with e-mails, phone numbers, user names and authors masked (module docstring)."""
    counts = counts if counts is not None else {}

    def sub(rx: re.Pattern[str], repl, value: str, label: str) -> str:  # type: ignore[no-untyped-def]
        def fn(m: re.Match[str]) -> str:
            counts[label] = counts.get(label, 0) + 1
            return repl(m) if callable(repl) else repl

        return rx.sub(fn, value)

    t = _mask_emails(text, counts)
    t = sub(_LINK_PHONE_RE, lambda m: m.group(1) + "[numero]", t, "numero")
    t = _TEXT_PHONE_RE.sub(lambda m: _mask_text_phone(m, counts), t)
    t = sub(_AUTHOR_PATH_RE, lambda m: m.group(1) + "[usuario]", t, "usuario")
    t = sub(_AUTHOR_QUERY_RE, lambda m: m.group(1) + "[usuario]", t, "usuario")
    for tag in _PERSON_TAGS:
        if "<" + tag in t.lower():
            t = _mask_tag_contents(t, tag, counts)
    return t


def _mask_json(obj: Any, counts: dict[str, int]) -> Any:
    if isinstance(obj, str):
        return mask_personal_data(obj, counts)
    if isinstance(obj, dict):
        return {k: _mask_json(v, counts) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_mask_json(v, counts) for v in obj]
    return obj


class ArtifactStore:
    """Writes evidence files and tracks which ones exist.

    ``directory`` None keeps everything in memory (unit tests). ``read_only``
    True (used by --rerender) loads the existing names and refuses writes.
    """

    def __init__(self, directory: Path | None, redactor: "Redactor", *, read_only: bool = False) -> None:
        self._dir = directory
        self._redactor = redactor
        self._read_only = read_only
        self._mem: dict[str, bytes] = {}
        self._written: dict[str, bool] = {}
        self._masked: dict[str, dict[str, Any]] = {}  # name -> {"sha256_original", "tapados"}
        if directory is not None and read_only:
            try:
                for p in sorted(directory.iterdir()):
                    if p.is_file() and NAME_RE.match(p.name):
                        self._written[p.name] = True
            except OSError:
                pass
        elif directory is not None:
            directory.mkdir(parents=True, exist_ok=True)

    def put_bytes(self, name: str, data: bytes, *, content_type: str | None = None) -> bool:
        """Write ``data`` (redacted) under ``name``. True on success; False on any OSError.

        Never overwrites an existing file of this run: a second put with the same
        name is a programming error (ValueError). Validates ``name`` with NAME_RE.
        ``content_type`` is the Content-Type of the response the body came from:
        its charset tells _mask_bytes how to read the body.
        """
        if self._read_only:
            raise ValueError("read-only artifact store: no writes in --rerender")
        if not isinstance(name, str) or not NAME_RE.match(name) or name in RESERVED_NAMES:
            raise ValueError(f"invalid artifact name: {name!r}")
        if name in self._written:
            raise ValueError(f"artifact written twice in one run: {name}")
        data = bytes(data)
        if name.endswith(_MASK_EXTENSIONS):
            data = self._mask_bytes(name, data, content_type)
        clean = self._redactor.scrub_bytes(data)
        if self._dir is None:
            self._mem[name] = clean
            self._written[name] = True
            return True
        try:
            with open(self._dir / name, "xb") as fh:  # "x": never overwrite evidence
                fh.write(clean)
        except OSError:
            self._written[name] = False
            return False
        self._written[name] = True
        return True

    def put_text(self, name: str, text: str) -> bool:
        """UTF-8 text variant of put_bytes (newline '\\n', no BOM)."""
        return self.put_bytes(name, text.encode("utf-8"))

    def put_json(self, name: str, obj: Any) -> bool:
        """JSON variant: json.dumps(obj, sort_keys=True, ensure_ascii=False, indent=2).

        Every string is masked with mask_personal_data first (numbers stay
        numbers, so the file is still valid JSON).
        """
        counts: dict[str, int] = {}
        original = json.dumps(obj, sort_keys=True, ensure_ascii=False, indent=2, default=str)
        masked = _mask_json(json.loads(original), counts) if name != MASKED else json.loads(original)
        if counts:
            self._masked[name] = {
                "sha256_original": hashlib.sha256(original.encode("utf-8")).hexdigest(),
                "tapados": dict(sorted(counts.items())),
            }
        text = json.dumps(self._redactor.scrub_json(masked), sort_keys=True, ensure_ascii=False, indent=2, default=str)
        return self.put_text(name, text + chr(10))

    def _mask_bytes(self, name: str, data: bytes, content_type: str | None = None) -> bytes:
        """mask_personal_data over an HTML/XML/text body, in the reading of _masking_readings that masks the most values.

        A tie keeps the first reading, so a body that only declares UTF-16 stays
        UTF-8 unless the UTF-16 reading finds more.
        """

        def mask(reading: _Reading) -> tuple[str, dict[str, int], _Reading]:
            counts: dict[str, int] = {}
            return mask_personal_data(reading.text, counts), counts, reading

        # max() keeps the first of equal values.
        masked, counts, reading = max(map(mask, _masking_readings(data, content_type)), key=lambda m: sum(m[1].values()))
        if not counts:
            return data
        self._masked[name] = {"sha256_original": hashlib.sha256(data).hexdigest(), "tapados": dict(sorted(counts.items()))}
        return reading.encode(masked)

    def masking_report(self) -> dict[str, dict[str, Any]]:
        """Per masked file: the SHA-256 of the original and how many values of each kind were masked."""
        return {k: dict(v) for k, v in sorted(self._masked.items())}

    def written(self, name: str) -> bool:
        """True when ``name`` was written successfully in this run (or exists, in read-only mode)."""
        return bool(self._written.get(name, False))

    def written_map(self) -> dict[str, bool]:
        """Every name attempted, mapped to whether it was written."""
        return dict(self._written)

    def read_bytes(self, name: str) -> bytes | None:
        """Return a stored artifact (memory or disk), or None."""
        if name in self._mem:
            return self._mem[name]
        if self._dir is None or not isinstance(name, str) or not NAME_RE.match(name):
            return None
        try:
            return (self._dir / name).read_bytes()
        except OSError:
            return None


_UTF16_BOMS: tuple[tuple[bytes, str], ...] = ((b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be"))
_UTF16_CHARSETS: frozenset[str] = frozenset({"utf-16", "utf-16-le", "utf-16-be"})


class _Reading(NamedTuple):
    """A body as text, and how to encode that text back to the body's bytes."""

    text: str
    codec: str
    errors: str = "replace"
    tail: bytes = b""  # the odd last byte of a UTF-16 body, kept as it came

    def encode(self, text: str) -> bytes:
        return text.encode(self.codec, errors=self.errors) + self.tail


def _utf16_reading(data: bytes, codec: str) -> _Reading | None:
    """``data`` read as ``codec`` (a UTF-16), or None when it does not round-trip.

    As tolerant as Response.text, which reads with errors="replace": a lone
    surrogate stays as it is (errors="surrogatepass") and an odd last byte is
    kept apart as ``tail``. So one malformed code unit, a short body or a
    surrogate pair cut at the end no longer leaves the whole body unmasked.
    """
    cut = len(data) - len(data) % 2
    try:
        text = data[:cut].decode(codec, errors="surrogatepass")
        if text.encode(codec, errors="surrogatepass") == data[:cut]:
            return _Reading(text, codec, "surrogatepass", data[cut:])
    except UnicodeError:
        pass
    return None


def _ascii_reading(data: bytes) -> _Reading:
    """UTF-8, else latin-1: every byte round-trips, and the masked values are ASCII in every ASCII-compatible charset."""
    try:
        return _Reading(data.decode("utf-8"), "utf-8")
    except UnicodeDecodeError:
        return _Reading(data.decode("latin-1"), "latin-1")


def _masking_readings(data: bytes, content_type: str | None) -> list[_Reading]:
    """The readings of ``data`` that _mask_bytes masks, the one a tie keeps first.

    A UTF-16 byte order mark decides, as in a browser: UTF-16 only. Without one,
    a body whose charset is UTF-16 as Response.text reads it (charset_of; the
    label "utf-16" means little-endian) has two readings, UTF-8 (else latin-1)
    and UTF-16. Masking both and keeping the one that masks more means a UTF-8
    page that only declares UTF-16 is still masked as UTF-8, and a UTF-16 one as
    UTF-16. Any other body is read as UTF-8, else latin-1.
    """
    for bom, codec in _UTF16_BOMS:
        if data.startswith(bom):
            reading = _utf16_reading(data, codec)
            return [reading if reading is not None else _ascii_reading(data)]
    readings = [_ascii_reading(data)]
    charset = charset_of(data, content_type)
    if charset in _UTF16_CHARSETS:
        reading = _utf16_reading(data, "utf-16-le" if charset == "utf-16" else charset)
        if reading is not None:
            readings.append(reading)
    return readings


def headers_as_text(status: int | None, reason: str, headers: list[tuple[str, str]], url: str) -> str:
    """Render a status line and headers as the ``headers-*.txt`` evidence format.

    First line ``<url>``, second ``HTTP/1.1 <status> <reason>``, then one
    ``Name: value`` per header in received order (Set-Cookie values replaced by
    "[omitido]": cookies are not evidence and may carry identifiers).
    """
    status_text = str(status) if status is not None else "(sin respuesta)"
    lines = [url, f"HTTP/1.1 {status_text} {reason or ''}".rstrip()]
    for name, value in headers:
        if name.lower() == "set-cookie":
            value = "[omitido]"
        lines.append(f"{name}: {value}")
    return chr(10).join(lines) + chr(10)
