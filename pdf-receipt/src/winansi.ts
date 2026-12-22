// The standard PDF fonts (Helvetica and the other thirteen) encode text as WinAnsi, which is
// Windows code page 1252. pdf-lib throws "WinAnsi cannot encode" on any character outside it, so
// one emoji in a customer name would stop the whole document. Every string goes through here
// before it is measured or drawn, and what comes out is guaranteed to encode.
//
// Per code point, after NFC (which composes the separate accents some phone keyboards send):
//   1. Printable ASCII, Latin-1 and the 27 extra CP1252 characters are kept.
//   2. Typographic stand-ins with an exact ASCII equivalent are mapped (minus sign, odd spaces,
//      non-breaking hyphen, primes).
//   3. Otherwise NFKC is tried ("Ａ" to "A", "ﬁ" to "fi", "⅓" to "1/3" through the stand-ins), then
//      NFD with the combining marks removed ("ő" to "o", "ș" to "s"). The first result that encodes
//      is used.
//   4. Anything else is dropped. Format characters and combining marks (zero-width joiners,
//      bidi overrides, variation selectors) are dropped silently; a dropped visible character is
//      counted so the caller can say that something was removed.

/** The CP1252 characters in 0x80 to 0x9F, the ones WinAnsi adds to Latin-1. */
const CP1252_EXTRAS = new Set(
  '\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D' +
    '\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178',
);

const SOFT_HYPHEN = 0xad;

/** Characters outside WinAnsi with an exact stand-in inside it. */
const STAND_INS: ReadonlyMap<string, string> = new Map([
  ['\u2212', '-'], // minus sign
  ['\u2010', '-'], // hyphen
  ['\u2011', '-'], // non-breaking hyphen
  ['\u2012', '-'], // figure dash
  ['\u2015', '-'], // horizontal bar
  ['\u2032', "'"], // prime
  ['\u2033', '"'], // double prime
  ['\u2044', '/'], // fraction slash
  ['\t', ' '],
  ...[0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000].map(
    (c): [string, string] => [String.fromCharCode(c), ' '],
  ),
]);

const LINE_BREAK = /\r\n|[\r\n\f\v\u0085\u2028\u2029]/u;
const SILENT = /^[\p{M}\p{Cf}\p{Cc}\p{Cs}]$/u;
const MARKS = /\p{M}/gu;

/**
 * NFC, on at most 30 combining marks in a row. Normalizing sorts each run of marks in time that
 * grows with the square of its length, so a longer run is cut first. 30 is the limit of Unicode's
 * Stream-Safe Text Format (UAX #15). An accent past the 30th mark no longer joins its letter.
 */
const composed = (s: string): string => s.replace(/(\p{M}{30})\p{M}+/gu, '$1').normalize('NFC');

/** True when every UTF-16 unit of `s` is a character WinAnsi encodes and the fonts can draw. */
export function isWinAnsi(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e) continue;
    if (c >= 0xa0 && c <= 0xff && c !== SOFT_HYPHEN) continue;
    if (CP1252_EXTRAS.has(s.charAt(i))) continue;
    return false;
  }
  return true;
}

export interface Sanitized {
  readonly text: string;
  /** Visible characters that had no WinAnsi form and were removed. */
  readonly dropped: number;
}

function withStandIns(s: string): string {
  let out = '';
  for (const ch of s) out += STAND_INS.get(ch) ?? ch;
  return out;
}

function sanitizeRun(run: string): Sanitized {
  let out = '';
  // The last piece written. Reading the end of `out` would copy the whole text at every fraction.
  let last = '';
  const write = (piece: string): void => {
    out += piece;
    last = piece;
  };
  let dropped = 0;
  for (const ch of run) {
    if (isWinAnsi(ch)) {
      write(ch);
      continue;
    }
    const standIn = STAND_INS.get(ch);
    if (standIn !== undefined) {
      write(standIn);
      continue;
    }
    // The NFKC form can hold characters that only a stand-in makes drawable: "⅓" is "1", U+2044, "3".
    const nfkc = ch.normalize('NFKC');
    const compat = withStandIns(nfkc);
    if (compat !== ch && compat.length > 0 && isWinAnsi(compat)) {
      // "1⅓" would read as eleven thirds without the space.
      write(nfkc.includes('\u2044') && /\d$/.test(last) ? ` ${compat}` : compat);
      continue;
    }
    const bare = withStandIns(ch.normalize('NFD').replace(MARKS, ''));
    if (bare !== ch && bare.length > 0 && isWinAnsi(bare)) {
      write(bare);
      continue;
    }
    if (!SILENT.test(ch)) dropped++;
  }
  return { text: out.replace(/ {2,}/g, ' ').trim(), dropped };
}

/**
 * One line of text, safe to draw. Line breaks become `separator` (" · " by default), so a
 * multi-line value pasted into a one-line field still reads as separate parts.
 */
export function toWinAnsiLine(value: string, separator = ' \u00B7 '): Sanitized {
  const parts = composed(value).split(LINE_BREAK).map(sanitizeRun);
  const text = parts
    .map((p) => p.text)
    .filter((t) => t.length > 0)
    .join(separator);
  return { text, dropped: parts.reduce((n, p) => n + p.dropped, 0) };
}

/** Paragraphs of text, safe to draw, split on line breaks. Empty paragraphs are kept as ''. */
export function toWinAnsiParagraphs(value: string): { paragraphs: string[]; dropped: number } {
  const parts = composed(value).split(LINE_BREAK).map(sanitizeRun);
  const paragraphs = parts.map((p) => p.text);
  while (paragraphs.length > 0 && paragraphs[paragraphs.length - 1] === '') paragraphs.pop();
  let first = 0;
  while (first < paragraphs.length && paragraphs[first] === '') first++;
  return { paragraphs: paragraphs.slice(first), dropped: parts.reduce((n, p) => n + p.dropped, 0) };
}
