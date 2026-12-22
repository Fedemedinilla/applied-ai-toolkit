/**
 * The parts of a built HTML page the checks need, read with a small tokenizer: inline scripts and
 * styles with the text the browser hashes, inline event handlers and style attributes, external
 * scripts, modulepreload links, Astro island URLs and `<meta http-equiv>` policies. It cuts the page
 * into tags where the browser does, but it is not a full HTML parser: it builds no tree.
 */
import { createHash } from 'node:crypto';

export type InlineKind = 'script-elem' | 'script-attr' | 'style-elem' | 'style-attr';

export interface InlineItem {
  readonly kind: InlineKind;
  /** The text the browser hashes: element content or the attribute value, with CRLF normalized. */
  readonly text: string;
  /** A short label for reports: the element, or the element and attribute name. */
  readonly label: string;
  /** Hash sources for this text, one per algorithm, quoted as they appear in a policy. */
  readonly hashes: { readonly sha256: string; readonly sha384: string; readonly sha512: string };
}

export interface PageParts {
  readonly inline: readonly InlineItem[];
  /**
   * `src` of external scripts a browser with module support loads, in document order. A classic
   * script with `nomodule` is skipped there ("prepare the script element"), so it is listed in
   * `nomoduleSrcs` instead.
   */
  readonly scriptSrcs: readonly string[];
  /** `src` of classic scripts with `nomodule`, the legacy bundles only old browsers load. */
  readonly nomoduleSrcs: readonly string[];
  /** `href` of `<link rel="modulepreload">`. */
  readonly modulePreloads: readonly string[];
  /** `component-url`, `renderer-url` and `before-hydration-url` of `<astro-island>` elements. */
  readonly islandUrls: readonly string[];
  /** Content of each `<meta http-equiv="Content-Security-Policy">` in `<head>`, entities decoded. */
  readonly metaPolicies: readonly string[];
  /**
   * `<meta>` policies the browser ignores: outside `<head>` (CSP3 applies a meta policy only when
   * the element is a child of head), inside `<noscript>` (raw text when scripts run) or inside
   * `<template>` (inert content). Also those after a template that this reader cannot follow
   * (see UNFOLLOWED). They are not in `metaPolicies`.
   */
  readonly ignoredMetaPolicies: ReadonlyArray<{ readonly content: string; readonly where: string }>;
  /** Text of inline scripts that run as JavaScript (classic or module), for import and syntax scans. */
  readonly inlineJs: readonly string[];
  /** `inlineJs` without classic `nomodule` scripts: what a browser with module support runs on load. */
  readonly inlineJsOnLoad: readonly string[];
  /**
   * True when a `<meta>` policy comes after a script, style or stylesheet link. A meta policy only
   * applies to what the parser meets after it, so anything earlier runs unrestricted.
   */
  readonly metaAfterContent: boolean;
}

// The JavaScript MIME type essences of the HTML standard. A <script> with one of these, an empty
// type or no type runs as a classic script.
const JS_MIME_TYPES = new Set([
  'application/ecmascript', 'application/javascript', 'application/x-ecmascript', 'application/x-javascript',
  'text/ecmascript', 'text/javascript', 'text/javascript1.0', 'text/javascript1.1', 'text/javascript1.2',
  'text/javascript1.3', 'text/javascript1.4', 'text/javascript1.5', 'text/jscript', 'text/livescript',
  'text/x-ecmascript', 'text/x-javascript',
]);

/**
 * How the browser treats a `<script>` by its type: JavaScript, another type that still goes through
 * the inline CSP check (import maps, speculation rules), or a data block (JSON-LD, templates),
 * which CSP does not apply to.
 */
export function scriptKind(type: string | undefined): 'js' | 'module' | 'checked' | 'data' {
  const essence = (type ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (essence === '' || JS_MIME_TYPES.has(essence)) return 'js';
  if (essence === 'module') return 'module';
  if (essence === 'importmap' || essence === 'speculationrules') return 'checked';
  return 'data';
}

// Every named reference that stands for one ASCII character, and nbsp. The names are case-sensitive.
// Any other name stands for text that no script type, keyword or URL scheme can hold.
const ENTITIES: ReadonlyMap<string, string> = new Map(Object.entries({
  Tab: '\t', NewLine: '\n', excl: '!', quot: '"', QUOT: '"', num: '#', dollar: '$', percnt: '%', amp: '&', AMP: '&', apos: "'",
  lpar: '(', rpar: ')', ast: '*', midast: '*', plus: '+', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', lt: '<', LT: '<',
  equals: '=', gt: '>', GT: '>', quest: '?', commat: '@', lsqb: '[', lbrack: '[', bsol: '\\', rsqb: ']', rbrack: ']', Hat: '^',
  lowbar: '_', UnderBar: '_', grave: '`', DiacriticalGrave: '`', lcub: '{', lbrace: '{', verbar: '|', vert: '|', VerticalLine: '|',
  rcub: '}', rbrace: '}', nbsp: '\u00a0',
}));

/** Decodes the entities that show up in attribute values. A numeric one needs no semicolon, as in the browser. */
export function decodeEntities(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z]+);)/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name !== undefined) return ENTITIES.get(name) ?? whole;
    const code = hex === undefined ? Number.parseInt(decimal ?? '', 10) : Number.parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** The three hash sources a policy can use for this text. */
export function hashSources(text: string): InlineItem['hashes'] {
  const digest = (algorithm: string) => `'${algorithm}-${createHash(algorithm).update(text, 'utf8').digest('base64')}'`;
  return { sha256: digest('sha256'), sha384: digest('sha384'), sha512: digest('sha512') };
}

// Elements the parser keeps in <head>. Any other start tag (and <body>) begins the body.
const HEAD_ELEMENTS = new Set(['base', 'basefont', 'bgsound', 'link', 'meta', 'noframes', 'noscript', 'script', 'style', 'template', 'title']);

// Start tags after which the parser may read <title> or <![CDATA[ in another way than readTags(): it
// drops the <title>, or takes it as an SVG element, and what follows is markup and not text. Anywhere
// else in the head they open the body, but inside a <template> they change where </template> closes it.
const UNFOLLOWED_TAGS = new Set(['col', 'math', 'select', 'svg']);
/** The place of a `<meta>` policy after a `<template>` that holds one of those tags. */
export const UNFOLLOWED = 'after a <template> that holds <col>, <math>, <select> or <svg>';

// The tokenizer of the HTML standard (13.2.5), reduced to where each tag starts and ends. A tag that
// never closes reads on to the end of the file and is dropped, as in the browser, so no text is read
// again from the next "<" and the time is linear in the size of the page. The whitespace is spelled
// out because \s also takes U+00A0, which the browser reads as part of a name.

// A comment, which also ends at "--!>" and, right after it opens, at ">" or "->". Then the doctype
// and the bogus comments "<!x>", "<?x>" and "</ x>", which end at the first ">".
const COMMENT = /<!--(?:-?>|[^]*?(?:--!?>|$))|<(?:[!?]|\/(?![a-z]))[^>]*>?/iy;
const TAG_NAME = /<(\/?)([a-z][^\t\n\f />]*)/iy;
// The end of the tag, or one attribute. A quote opens a value only after "=".
const ATTRIBUTE = /[\t\n\f /]*(?:>|([^\t\n\f />][^\t\n\f />=]*)(?:[\t\n\f ]*=[\t\n\f ]*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\t\n\f >"'][^\t\n\f >]*)?))?)/y;
const SCRIPT_MARK = /<!--|-->|<\/?script(?=[\t\n\f />])/gi;

// Elements whose content the parser reads as text, each with the end tag that closes it. A <meta> or
// <script> written inside one is not an element. A name such as <style-switcher> is not one of them.
// <noscript> is, when scripts run; readTags() still reads what it holds and marks it.
const TEXT_END: ReadonlyMap<string, RegExp> = new Map([
  ...['style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'].map((name) => [name, new RegExp(`</${name}(?=[\\t\\n\\f />])`, 'gi')] as const),
  // <plaintext> has no end tag: everything after it is text.
  ['plaintext', /(?!)/g],
]);

function matchAt(re: RegExp, html: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(html);
}

/** The attributes that follow a tag name, and where the tag ends. Undefined when the file ends first. */
function readAttributes(html: string, from: number): { attrs: Map<string, string>; end: number } | undefined {
  const attrs = new Map<string, string>();
  let at = from;
  for (let m = matchAt(ATTRIBUTE, html, at); m !== null; m = matchAt(ATTRIBUTE, html, at)) {
    at += m[0].length;
    const name = m[1]?.toLowerCase();
    if (name === undefined) return { attrs, end: at };
    if (!attrs.has(name)) attrs.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));
  }
  return undefined;
}

/** Attributes of a start tag, names lowercased, values entity-decoded. A repeated name keeps the first, as in HTML. */
export function parseAttributes(tag: string): Map<string, string> {
  return readAttributes(tag, matchAt(TAG_NAME, tag, 0)?.[0].length ?? 0)?.attrs ?? new Map();
}

/** Where the text of a script ends. After a "<!--" in it, a "<script" hides the next "</script". */
function scriptEnd(html: string, from: number): number {
  let state: 'plain' | 'comment' | 'nested' = 'plain';
  for (let m = matchAt(SCRIPT_MARK, html, from); m !== null; m = SCRIPT_MARK.exec(html)) {
    if (m[0] === '-->') state = 'plain';
    else if (m[0] === '<!--') {
      if (state === 'plain') state = 'comment';
      SCRIPT_MARK.lastIndex -= 2; // The same dashes can close it: "<!-->".
    } else if (m[0][1] !== '/') state = state === 'comment' ? 'nested' : state;
    else if (state === 'nested') state = 'comment';
    else return m.index;
  }
  return html.length;
}

interface Tag {
  readonly closing: boolean;
  readonly name: string;
  readonly attrs: Map<string, string>;
  /** What a text element holds, such as a script. */
  readonly text: string;
  /** True when text that is not whitespace stands between the previous tag and this one. */
  readonly afterText: boolean;
  readonly inNoscript: boolean;
}

/** The tags of a page in document order, without the ones written inside comments and text elements. */
function* readTags(html: string, inNoscript = false): Generator<Tag> {
  let end = 0;
  let afterText = false;
  // An entity can stand for whitespace, such as &#32;. The whitespace is the parser's, without U+00A0.
  const isText = (text: string) => /[^\t\n\f\r ]/.test(decodeEntities(text));
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', end)) {
    afterText ||= isText(html.slice(end, at));
    const open = matchAt(TAG_NAME, html, at);
    if (open === null) {
      const comment = matchAt(COMMENT, html, at);
      afterText ||= comment === null; // A "<" that opens nothing is text.
      end = at + (comment?.[0].length ?? 1);
      continue;
    }
    const tag = readAttributes(html, at + open[0].length);
    if (tag === undefined) return;
    const closing = open[1] === '/';
    // Only A to Z, as the browser does: toLowerCase() would turn a Kelvin sign into a k.
    const name = (open[2] ?? '').replace(/[A-Z]/g, (c) => c.toLowerCase());
    end = tag.end;
    const textEnd = closing || (inNoscript && name === 'noscript') ? undefined : TEXT_END.get(name);
    if (textEnd !== undefined) end = matchAt(textEnd, html, end)?.index ?? html.length;
    else if (!closing && name === 'script') end = scriptEnd(html, end);
    const text = html.slice(tag.end, end);
    yield { closing, name, attrs: tag.attrs, text, afterText, inNoscript };
    afterText = false;
    if (textEnd !== undefined && name === 'noscript') yield* readTags(text, true);
  }
}

export function parsePage(html: string): PageParts {
  const inline: InlineItem[] = [];
  const scriptSrcs: string[] = [];
  const nomoduleSrcs: string[] = [];
  const inlineJsOnLoad: string[] = [];
  const modulePreloads: string[] = [];
  const islandUrls: string[] = [];
  const metaPolicies: string[] = [];
  const ignoredMetaPolicies: Array<{ content: string; where: string }> = [];
  const inlineJs: string[] = [];
  // Where the tree builder is, reduced to what decides whether a <meta> lands in <head>: before or
  // in head, after </head> (a head element there still goes into head), or in the body.
  let where: 'head' | 'after-head' | 'body' = 'head';
  let template = 0;
  let unfollowed = false;
  let contentSeen = false;
  let metaAfterContent = false;
  const add = (kind: InlineKind, text: string, label: string) => inline.push({ kind, text, label, hashes: hashSources(text) });

  // The HTML parser turns CRLF and lone CR into LF before tokenizing, so element content and
  // attribute values alike are hashed with LF. A CR written as &#13; is decoded later and stays.
  // The byte order mark at the start of a file is not text.
  for (const { closing, name: tagName, attrs, text, afterText, inNoscript } of readTags(html.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))) {
    if (afterText && template === 0 && !inNoscript) where = 'body';
    if (closing) {
      if (inNoscript) continue;
      if (tagName === 'template') template = Math.max(0, template - 1);
      else if (template > 0) continue;
      else if (tagName === 'head' && where === 'head') where = 'after-head';
      // The other end tags the parser does not ignore here: each of them opens the body.
      else if (tagName === 'body' || tagName === 'html' || tagName === 'br') where = 'body';
      continue;
    }
    // Inside a template nothing joins the document, so the head does not end there.
    const metaPlace = template ? 'inside <template>' : inNoscript ? 'inside <noscript>' : unfollowed ? UNFOLLOWED : where === 'body' ? 'outside <head>' : undefined;
    const inHead = HEAD_ELEMENTS.has(tagName) && !(tagName === 'noscript' && where === 'after-head');
    if (template === 0 && tagName !== 'html' && tagName !== 'head' && !inHead) where = 'body';
    if (tagName === 'template' && !inNoscript) template++;
    if (template > 0 && where !== 'body' && UNFOLLOWED_TAGS.has(tagName)) unfollowed = true;

    for (const [name, value] of attrs) {
      if (/^on[a-z]+$/.test(name)) add('script-attr', value, `<${tagName} ${name}>`);
    }
    if (attrs.has('style')) add('style-attr', attrs.get('style') ?? '', `<${tagName} style>`);
    const isStylesheet = tagName === 'link' && (attrs.get('rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet');
    if (tagName === 'style' || isStylesheet || (tagName === 'script' && scriptKind(attrs.get('type')) !== 'data')) contentSeen = true;
    if (tagName === 'script') {
      const src = attrs.get('src');
      const kind = scriptKind(attrs.get('type'));
      // nomodule only applies to classic scripts; a module script with it still runs.
      const legacy = kind === 'js' && attrs.has('nomodule');
      if (src !== undefined) {
        if (legacy) nomoduleSrcs.push(src);
        else if (kind === 'js' || kind === 'module') scriptSrcs.push(src);
        continue;
      }
      if (kind === 'data') continue;
      // "Prepare the script element" stops before any CSP check when there is no src and the text
      // is empty, so an empty <script></script> needs no hash. Whitespace-only text is still checked.
      if (text === '') continue;
      add('script-elem', text, `<script${kind === 'module' ? ' type="module"' : kind === 'checked' ? ` type="${attrs.get('type')}"` : ''}>`);
      if (kind !== 'checked') {
        inlineJs.push(text);
        if (!legacy) inlineJsOnLoad.push(text);
      }
    } else if (tagName === 'style') {
      add('style-elem', text, '<style>');
    } else if (tagName === 'link') {
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
      const href = attrs.get('href');
      if (rel.includes('modulepreload') && href) modulePreloads.push(href);
    } else if (tagName === 'astro-island') {
      for (const name of ['component-url', 'renderer-url', 'before-hydration-url']) {
        const url = attrs.get(name);
        if (url) islandUrls.push(url);
      }
    } else if (tagName === 'meta' && (attrs.get('http-equiv') ?? '').toLowerCase() === 'content-security-policy') {
      const content = attrs.get('content') ?? '';
      if (metaPlace !== undefined) ignoredMetaPolicies.push({ content, where: metaPlace });
      else {
        metaPolicies.push(content);
        if (contentSeen) metaAfterContent = true;
      }
    }
  }
  return { inline, scriptSrcs, nomoduleSrcs, modulePreloads, islandUrls, metaPolicies, ignoredMetaPolicies, inlineJs, inlineJsOnLoad, metaAfterContent };
}
