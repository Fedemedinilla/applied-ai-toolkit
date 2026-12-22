/**
 * Text helpers for the two emails. The notice to the site owner carries the message whole; the
 * acknowledgment goes to an address the visitor typed, so what it quotes is cut and has every
 * link removed (see quote()).
 */

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * The first `max` UTF-16 units of `s`, without a high surrogate left alone at the end: a cut
 * through an emoji would otherwise send a broken character that providers show as U+FFFD or refuse.
 */
export function cut(s: string, max: number): string {
  const head = s.slice(0, max);
  const last = head.charCodeAt(head.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}

/** A subject or a name is one line: a newline inside would split a header or leave text hanging. */
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Line endings as `\n`. Browsers send a textarea's newlines as CRLF in a native form post. */
export const lf = (s: string): string => s.replace(/\r\n?/g, '\n');

/** Paragraphs and line breaks of a plain-text message, kept in the HTML part. */
export function paragraphs(s: string): string {
  return lf(s)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/**
 * A whole HTML document, not a fragment. An HTML part with no <html> tag is a standard spam
 * signal (SpamAssassin's HTML_MIME_NO_HTML_TAG).
 */
export function htmlDocument(body: string, lang: string, title: string): string {
  return (
    `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(title)}</title></head>` +
    '<body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a">' +
    `${body}</body></html>`
  );
}

/**
 * A bare domain with any TLD: labels of letters, combining marks, digits, `_` or `-` joined by
 * dots, ending in a TLD of two or more letters in any script or a punycode one, plus whatever
 * follows up to whitespace. Marks count because Devanagari or Tamil words (`.भारत`) and a
 * decomposed accent (`cafe` plus U+0301) carry them inside the label.
 * The edges are lookarounds because `\b` only knows ASCII letters and would miss `пример.рф`. No
 * dot in the lookbehind, so a domain right after an ellipsis still starts a match. The cost is a
 * few false positives in the quote ("gracias.Saludos", "EE.UU."), which is the cheaper mistake.
 */
const DOMAIN = /(?<![\p{L}\p{M}\p{N}_-])[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)*\.(?:\p{L}[\p{L}\p{M}]+|xn--[a-z0-9-]+)(?![\p{L}\p{M}\p{N}_-])\S*/giu;

/**
 * Removes Markdown links, URLs, `www.` hosts and bare domains, writing `placeholder` instead. The
 * scheme has no `\b` before it: "_http://" and "1http://" have no word boundary there.
 *
 * An invisible character inside a URL splits it for the patterns and not for the reader, so the text
 * is also read without them. They are only taken out when that finds a link: emoji and Persian need
 * their joiners.
 */
export function stripLinks(s: string, placeholder: string): string {
  const visible = s.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');
  const stripped = withoutLinks(visible, placeholder);
  return withoutLinks(stripped === visible ? s : stripped, placeholder);
}

function withoutLinks(s: string, placeholder: string): string {
  return s
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, placeholder)
    .replace(/\bwww\.\S+/gi, placeholder)
    .replace(DOMAIN, placeholder);
}

/**
 * The quote of the message in the acknowledgment: no links, at most `max` characters. Filtered
 * again after the cut, because a cut can turn text the pattern skipped ("x.example-y" with the
 * "-y" past the limit) into a clean, clickable domain.
 */
export function quote(message: string, max: number, placeholder: string): string {
  const clean = stripLinks(message, placeholder).trim();
  const short = clean.length > max ? `${cut(clean, max).trimEnd()}…` : clean;
  return stripLinks(short, placeholder);
}

/**
 * The name, as a greeting and nothing more: one line, short, filtered after the cut. Links are
 * removed with no placeholder ("Hi [link]," reads as a template bug), so a name that was only a
 * link comes back as `fallback`.
 */
export function greeting(name: string, max: number, fallback: string): string {
  const n = oneLine(stripLinks(cut(oneLine(stripLinks(name, '')), max), ''));
  return n || fallback;
}
