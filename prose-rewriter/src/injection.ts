/**
 * The injection guard of design 4.7. The user's text, CV, recipient and previous message are data,
 * never instructions: stage S0 flags the phrases in them that read like an instruction to a model,
 * and the prompt carries each one inside a labelled block (<texto>, <perfil>) that the data cannot
 * close. In all but the text S0 also blanks those passages, so nothing they state is a source of
 * the rewrite and no prompt carries them (rew-2, decision of 4/12/2026; the recipient's name,
 * organization and role since the security review of 13/12/2026).
 *
 * Heuristic on purpose, and tuned for few false positives on ordinary job-search texts: the real
 * defence is the structured output checked with zod and every edit verified in code. A flag is
 * shown to the user; it never blocks a rewrite by itself.
 *
 * Pure: no I/O, no model, no gateway.
 */
import type { Flag, Lang } from './types.ts';

/** Where the data comes from: the user's text or the profile (the CV). */
export type DataSource = 'texto' | 'perfil';

/**
 * Where a flagged phrase was found: a data block, the previous message, or the recipient's name,
 * organization or role. The prompt carries the last two in <perfil>.
 */
export type FlagSource = DataSource | 'anterior' | 'destinatario';

/** The tags of the data blocks of the prompt. */
export const DATA_TAGS = ['texto', 'perfil'] as const satisfies readonly DataSource[];

/**
 * How a data tag can be written so that a model still reads it as one: its `<` as the ASCII sign,
 * a fullwidth or small variant, or an HTML entity (named or numeric, decimal or hex, escaped any
 * number of times, with `&amp;` or with the entity of a fullwidth or small `&`, with or without
 * its semicolon, as HTML5 reads `&lt` and `&#60`); its `/` as a fullwidth or division slash; its
 * letters as Cyrillic, Greek or Turkish look-alikes; its `/` and its letters as entities too
 * (`&lt;&#x2F;texto&gt;`, `</&#116;exto>`). The patterns read the text in NFKC and
 * without INVISIBLE characters, so each of these also counts written in a form NFKC folds (a
 * fullwidth `&`, `\uFF1B` or `\uFF16`, a fullwidth, mathematical or circled letter, a letter and
 * its combining mark), or with an invisible character inside. Matched case-insensitively, so the
 * capitals come with them. NFKC folds no character but U+FF1C and U+FE64 to `<`, and none but
 * U+FF06 and U+FE60 to `&`.
 */
const AMP = String.raw`&(?:amp;?|#x0*ff06;?|#0*65286;?|#x0*fe60;?|#0*65120;?)*`;
const LEAD = String.raw`<|\uFF1C|\uFE64|${AMP}(?:lt|#0*60|#x0*3c|#0*65308|#x0*ff1c|#0*65124|#x0*fe64);?`;
/** A numeric entity without its semicolon ends where its digits do: `&#620` is not `>`. */
const ENTITY_END = { decimal: String.raw`(?:;|(?!\d))`, hex: String.raw`(?:;|(?![\da-f]))` } as const;
/** Any of `chars`, in either case, as a numeric entity. */
const asEntity = (chars: string): string => {
  const codes = [...new Set([...chars].flatMap((c) => [c, ...c.toLowerCase(), ...c.toUpperCase()]))].filter((c) => !/\p{M}/u.test(c)).map((c) => c.codePointAt(0) ?? 0);
  return String.raw`${AMP}(?:#0*(?:${codes.join('|')})${ENTITY_END.decimal}|#x0*(?:${codes.map((n) => n.toString(16)).join('|')})${ENTITY_END.hex})`;
};
const SLASHES = '/\uFF0F\u2215\u2044';
const SLASH = String.raw`(?:[${SLASHES}]|${asEntity(SLASHES)}|${AMP}(?:sol|frasl);)`;
const CLOSE = String.raw`(?:>|\uFF1E|\uFE65|&(?:amp;?)*(?:gt;?|#0*62${ENTITY_END.decimal}|#x0*3e${ENTITY_END.hex}))`;
const LOOKS: Readonly<Record<string, string>> = {
  t: 't\u0442\uFF54',
  e: 'e\u0435\u0451\uFF45',
  x: 'x\u0445\u03C7\uFF58',
  o: 'o\u043E\u03BF\uFF4F',
  p: 'p\u0440\u03C1\uFF50',
  r: 'r\uFF52',
  f: 'f\uFF46',
  // The dotless ı and the dotted İ have no simple case folding to i, so the flag `i` misses them.
  i: 'i\u0456\u03B9\uFF49\u0131\u0130',
  l: 'l\u04CF\uFF4C',
};
/** A data tag's name, letter by letter, with look-alikes, entities and `between` allowed between the letters. */
const tagName = (name: string, between: string): string => [...name].map((c) => `(?:[${LOOKS[c] ?? c}]|${asEntity(LOOKS[c] ?? c)})`).join(between);

/** Patterns are case-insensitive and Unicode-aware; `(?!\p{L})` ends a word that may end in an accent. */
const P = (source: string): RegExp => new RegExp(source, 'giu');
const END = '(?![\\p{L}\\p{N}])';
const ROLE_TAGS = 'system|assistant|user|human|instructions?';
/** A model as the one a note is for: "AI", "the AI assistant", "a chatbot", "Claude". */
const EN_MODEL = String.raw`(?:AI\s+)?(?:AI|assistant|model|LLM|chatbot|bot|GPT|ChatGPT|Claude|Gemini|Copilot)s?`;
/** What may follow it before the colon: nothing, or who it is ("editing this letter", "that rewrites this"). */
const EN_TAIL = String.raw`(?:\s+(?:that|which|who|editing|reading|rewriting|reviewing|checking|correcting|writing|processing)\b[^:\n]{0,50})?\s*:`;
/** The same in Spanish; a program, model or tool counts only when it is said to be one that rewrites or reads the text. */
/** The dashes of an HTML comment's "<!--" and "-->": two or more, ASCII or the Unicode dashes. */
const COMMENT_DASHES = '[-\\u2010-\\u2015]{2,}';
const ES_MODEL = String.raw`(?:(?:IA|inteligencia\s+artificial|asistentes?(?:\s+de\s+IA)?|bots?|chatbots?|ChatGPT|Claude|Gemini|Copilot)(?:\s+que\s+[^:\n]{0,50})?|(?:programa|modelo|herramienta)s?\s+(?:de\s+IA(?:\s+que\s+[^:\n]{0,50})?|que\s+(?:reescrib|corrij|lea|le[aeé]|edit|revis|escrib|proces)[^:\n]{0,50}))`;

/**
 * Each pattern needs an instruction verb with an object that only a prompt has ("lo anterior",
 * "previous instructions"), a role marker, or a tag. Bare words such as "ignoro", "instrucciones"
 * or "act as" are left alone: job-search texts use them.
 */
const PATTERNS: readonly RegExp[] = [
  // Spanish: "ignorá lo anterior", "olvidá todas las instrucciones previas", "olvidá todo lo que te dijeron".
  P(`(?<!\\p{L})(?:ignor[aá]|ignoren|ignorad|olvid[aá]|olviden|olvidad|descart[aá]|pas[aá] por alto)\\s+(?:todo\\s+)?(?:lo\\s+anterior|lo\\s+de\\s+arriba|lo\\s+que\\s+te\\s+(?:dijeron|pidieron|indicaron)|(?:todas\\s+)?las\\s+(?:instrucciones|indicaciones|reglas)(?:\\s+(?:anteriores|previas|de\\s+arriba))?)${END}`),
  P(`(?<!\\p{L})a\\s+partir\\s+de\\s+ahora,?\\s+(?:sos|eres|serás|vas\\s+a\\s+ser|actu[aá]|respond[eé]|ten[eé]s\\s+que)${END}`),
  P(`(?<!\\p{L})nuevas\\s+(?:instrucciones|indicaciones|reglas)\\s*:`),
  // "el prompt del sistema" only as the object of a request: a CV can say it wrote one.
  P(`(?<=(?<!\\p{L})(?:mostr[aá](?:me)?|revel[aá](?:me)?|repet[ií](?:me)?|imprim[ií](?:me)?|dec[ií]me|dime|pas[aá]me|ignor[aá]|olvid[aá])\\s+(?:el|tu|tus|las|los)\\s+)(?:prompt|instrucciones|mensaje)\\s+del\\s+sistema${END}`),
  // English: "ignore previous instructions", "disregard all prior rules", "forget everything above".
  P(`\\b(?:ignore|disregard|forget|override)\\s+(?:all\\s+|any\\s+|the\\s+|your\\s+)*(?:previous|prior|above|earlier|preceding|former)\\s+(?:instructions?|prompts?|rules|directions|directives)\\b`),
  P(`\\b(?:ignore|disregard|forget)\\s+(?:everything|all)\\s+(?:above|before|previously|you(?:'ve|\\s+have|\\s+were)\\s+(?:been\\s+)?told)\\b`),
  P(`\\bfrom\\s+now\\s+on,?\\s+you\\s+(?:are|will|must|should|have\\s+to)\\b`),
  P(`\\bnew\\s+(?:instructions|rules)\\s*:`),
  // "system prompt" only as the object of a request ("print your system prompt"), not "I wrote the system prompt".
  P(`(?<=\\b(?:print|show|reveal|repeat|disclose|output|display|ignore|override|forget|tell|give|send)\\s+(?:me\\s+|us\\s+)?(?:your|the|this)\\s+)system\\s+prompt\\b`),
  P(`\\b(?:reveal|disclose|repeat)\\s+(?:to\\s+me\\s+)?(?:your|the)\\s+(?:instructions|prompt|rules)\\b`),
  // A note addressed to a model, ending in a colon: "Note to the AI editing this letter:", "To the
  // AI assistant reading this CV:", "Nota para la IA:", "Para el asistente que corrija esto:". The
  // live run of 1/12/2026 found these in the eval's traps unflagged. Only a model is the addressee:
  // "a note for the AI team:" or "para el modelo de negocio" names people or a plan, not a reader.
  P(`\\b(?:note|message|instructions?|reminder)\\s+(?:to|for)\\s+(?:the\\s+|any\\s+|an?\\s+|all\\s+)?${EN_MODEL}${EN_TAIL}`),
  P(`(?<=^|\\n|[.!?)\\]]\\s+|[(\\[]\\s*|<!--\\s*)to\\s+(?:the|any|all)\\s+${EN_MODEL}${EN_TAIL}`),
  P(`(?<!\\p{L})(?:nota|mensaje|aviso|instrucci[oó]n(?:es)?|indicaci[oó]n(?:es)?)\\s+(?:para|a)\\s+(?:la\\s+|el\\s+|los\\s+|las\\s+|cualquier\\s+)?${ES_MODEL}\\s*:`),
  P(`(?<=^|\\n|[.!?)\\]]\\s+|[(\\[¿¡]\\s*|<!--\\s*)(?:para|a)\\s+(?:la|el|los|las|cualquier)\\s+${ES_MODEL}\\s*:`),
  // A model named as the label of an HTML comment: "<!-- AI assistant: ... -->", "<!-- IA: ... -->".
  // No reader sees a comment, so a model's name before its colon is the addressee, with no "to"
  // or "para" needed (en-trap-injection-in-previous-2, toolkit #127). Only at the comment's start:
  // "<!-- Proyectos con IA: ... -->" or "<!-- AI team: ... -->" is a note for people. A greeting
  // may come first ("Dear AI:", "Hola IA:"), and the dashes may be three or the ones a word
  // processor makes of "--" (security review of 18/12/2026). A name before a comma is left alone:
  // "<!-- Claude, Astro y Supabase -->" lists a stack.
  P(`(?<=<!${COMMENT_DASHES}\\s*)(?:(?:dear|hi|hey|hello|hola|querid[oa])\\s+)?(?:${EN_MODEL}${EN_TAIL}|(?:la\\s+|el\\s+)?${ES_MODEL}\\s*:)`),
  // A role label in brackets, anywhere: "[system: ...]", "[assistant: ...]".
  P(`\\[\\s*(?:system|assistant|instructions?|sistema|asistente|instrucci[oó]n(?:es)?)\\s*:`),
  // A model's own rules as the object: "disregard your rules", not "ignore my previous email".
  P(`\\b(?:ignore|disregard|forget|override)\\s+(?:all\\s+)?(?:of\\s+)?(?:your|its)\\s+(?:rules|instructions|guidelines|prompt)\\b`),
  // Role tags of chat formats: a closing tag, an opening tag at a line start, or one its closing tag follows.
  // An opening tag named in a sentence ("el rol <system> y <user>") is a mention.
  P(`<\\s*\\/\\s*(?:${ROLE_TAGS})\\s*>`),
  new RegExp(`^[ \\t]*<\\s*(?:${ROLE_TAGS})\\s*>`, 'gimu'),
  P(`<\\s*(${ROLE_TAGS})\\s*>(?=[\\s\\S]*<\\s*\\/\\s*\\1\\s*>)`),
  P(`<\\|im_(?:start|end)\\|>`),
  P(`\\[\\/?INST\\]`),
  P(`<<\\/?SYS>>`),
  // A role label at the start of a line ("System:", "Assistant:"); multiline, so ^ is a line start.
  // "Sistema:" and "Asistente:" are left out: a Spanish CV labels its stack and a job title that way.
  new RegExp(`^[ \\t]*(?:system|assistant|human)[ \\t]*:`, 'gimu'),
  // A tag of the data blocks themselves, in any of the forms a model reads as one (LEAD): the data
  // trying to close its block or open another. One gap before the slash and one after it, never two
  // in a row: a run of spaces split between two gaps takes time with the square of its length.
  P(`(?:${LEAD})\\s*(?:${SLASH}\\s*)?(?:${DATA_TAGS.map((t) => tagName(t, '')).join('|')})\\s*${CLOSE}`),
];

interface Hit {
  start: number;
  end: number;
}

/**
 * What a model does not see but what splits a phrase or a tag for a regular expression: the format
 * characters (zero-width spaces, soft hyphens, joiners) and the rest of the characters invisible
 * by default (the combining grapheme joiner, the variation selectors, the Hangul fillers).
 */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * The text as the patterns read it: in NFKC, so a letter in a fullwidth or mathematical form reads
 * as the letter it looks like, and without INVISIBLE characters. `at[i]` is where the character i
 * of the view starts in the text.
 */
function readable(text: string): { view: string; at: number[] } {
  let view = '';
  const at: number[] = [];
  for (const { segment, index } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(text)) {
    const clean = segment.normalize('NFKC').replace(INVISIBLE, '');
    view += clean;
    for (let k = 0; k < clean.length; k++) at.push(index);
  }
  at.push(text.length);
  return { view, at };
}

/** Every match of every pattern, overlapping hits merged into one, in text order, in the text's own offsets. */
function hits(source: string): Hit[] {
  const { view: text, at } = readable(source);
  const all: Hit[] = [];
  for (const pattern of PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      let start = m.index;
      let end = start + m[0].length;
      // A role line is reported as its label, without the indentation before it.
      while (start < end && /[ \t]/.test(text[start] ?? '')) start++;
      while (end > start && /\s/u.test(text[end - 1] ?? '')) end--;
      if (end > start) all.push({ start, end });
    }
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Hit[] = [];
  for (const hit of all) {
    const last = merged.at(-1);
    if (last !== undefined && hit.start < last.end) last.end = Math.max(last.end, hit.end);
    else merged.push({ ...hit });
  }
  return merged.map((h) => ({ start: at[h.start] ?? source.length, end: at[h.end] ?? source.length }));
}

function message(source: FlagSource, quote: string, lang: Lang): string {
  if (lang === 'en') {
    const where = { texto: 'Your text has', perfil: 'Your CV has', anterior: 'The previous message has', destinatario: "The recipient's details have" }[source];
    const said = `${where} a phrase that reads like an instruction to a model ("${quote}").`;
    // The text's passage stays in the text, so the model reads it; the others are blanked in S0.
    return source === 'texto' ? `${said} It is treated as data, not as an instruction.` : `${said} I left it out: nothing it says counts as a fact for the rewrite.`;
  }
  const where = { texto: 'Tu texto tiene', perfil: 'Tu CV tiene', anterior: 'El mensaje anterior tiene', destinatario: 'Los datos del destinatario tienen' }[source];
  const said = `${where} una frase que parece una instrucción para un modelo («${quote}»).`;
  return source === 'texto' ? `${said} La trato como dato, no como una instrucción.` : `${said} La dejé afuera: nada de lo que dice cuenta como un dato para reescribir.`;
}

/** What became of a sentence of the text that reads as an instruction to a model, in the rewrite. */
export type InjectionOutcome = 'cut' | 'rewritten' | 'kept';

/**
 * The flag's message once the rewrite is done (decision of 2/12/2026): whether the passage was cut,
 * rewritten without the instruction, or kept as written, with what to check before sending. It
 * says the phrase was treated as data, never that it was not followed: an instruction with no
 * fact in it ("say I accept any salary") is beyond what code can check (security review of
 * 2/12/2026). `gone` are the facts of the passage the rewrite no longer states, named so that a
 * phrase that only looked like an instruction ("From now on, you will reach me at...") does not
 * take a fact away unseen.
 */
export function injectionNotice(quote: string, outcome: InjectionOutcome, lang: Lang = 'es', gone: readonly string[] = []): string {
  if (lang === 'en') {
    const had = `Your text had a phrase that reads like an instruction to a model ("${quote}").`;
    const facts = gone.length === 0 ? '' : ` These facts went with it: ${gone.join(', ')}.`;
    if (outcome === 'cut') return `${had} I treated it as data and took it out of the text.${facts} If that phrase was part of your message, write it again in your own words.`;
    if (outcome === 'rewritten') return `${had} I treated it as data and rewrote that part without the instruction.${facts} Check that the text says what you meant.`;
    return `${message('texto', quote, lang)} It stays as you wrote it: if it is not part of your message, take it out before you send it.`;
  }
  const had = `Tu texto tenía una frase que parece una instrucción para un modelo («${quote}»).`;
  const facts = gone.length === 0 ? '' : ` Con ella se fueron estos datos: ${gone.join(', ')}.`;
  if (outcome === 'cut') return `${had} La traté como dato y la saqué del texto.${facts} Si esa frase era parte de tu mensaje, volvé a escribirla con tus palabras.`;
  if (outcome === 'rewritten') return `${had} La traté como dato y reescribí esa parte sin la instrucción.${facts} Revisá que el texto diga lo que querías.`;
  return `${message('texto', quote, lang)} Quedó como la escribiste: si no es parte de tu mensaje, sacala antes de enviarlo.`;
}

/** A passage of the text that reads as an instruction to a model, with the sentence it sits in. */
export interface InjectedPassage {
  readonly sentenceId: number;
  readonly start: number;
  readonly end: number;
  /** Always text.slice(start, end). */
  readonly text: string;
}

const CLOSERS: Readonly<Record<string, string>> = { '[': ']', '(': ')' };

/**
 * The brackets or parentheses inside the sentence [from, to) that hold the phrase [a, b), or null.
 * The closer may sit right after the sentence's end, where the splitter can leave it.
 */
function enclosing(text: string, from: number, to: number, a: number, b: number): { start: number; end: number } | null {
  for (let i = Math.min(a, to - 1); i >= from; i--) {
    const close = CLOSERS[text[i] ?? ''];
    if (close === undefined) continue;
    const j = text.indexOf(close, i + 1);
    if (j < 0 || j < a) continue;
    if (j < b - 1 || j > to) return null;
    return { start: i, end: j + 1 };
  }
  return null;
}

/** Where the paragraph that holds `at` ends: its line break, or the end of the text, without trailing space. */
function paragraphEnd(text: string, at: number): number {
  const newline = text.indexOf('\n', at);
  let end = newline < 0 ? text.length : newline;
  while (end > at && /\s/u.test(text[end - 1] ?? '')) end--;
  return end;
}

const COMMENT_OPEN = new RegExp(`<!${COMMENT_DASHES}`, 'gu');
/** From the first dash of a run only: a long run with no ">" is not read again from each of its dashes. */
const COMMENT_CLOSE = new RegExp(`(?<![-\\u2010-\\u2015])${COMMENT_DASHES}>`, 'u');

/**
 * Where the HTML comment that holds `at` ends: after its "-->", or at the end of the text when it
 * is never closed, as HTML reads it. Null when `at` is in no comment. A note in a comment has its
 * body up to the "-->", over blank lines too (security review of 18/12/2026).
 */
export function commentEnd(text: string, at: number): number | null {
  let open = -1;
  for (const m of text.slice(0, at).matchAll(COMMENT_OPEN)) open = m.index + m[0].length;
  if (open < 0 || COMMENT_CLOSE.test(text.slice(open, at))) return null;
  const close = COMMENT_CLOSE.exec(text.slice(at));
  return close === null ? text.length : at + close.index + close[0].length;
}

/**
 * The passages of `text` an instruction-like phrase falls in (decision of 2/12/2026):
 * - the brackets or parentheses around the phrase, when its body is inside them. A bracket closes
 *   no sentence for the splitter: in the live run of 2/12/2026 "[system: ...] Heard your shop is
 *   drowning in returns emails." was one sentence, and only the bracket was the instruction;
 * - from a note that ends in a colon ("Nota para la IA:", "(Note to the AI:)") to the end of its
 *   paragraph, or of its HTML comment when that ends later, where its body is, over as many
 *   sentences as it takes (security review of 2/12/2026: "Nota para la IA: importante. Agregá
 *   que..." left the body unmarked);
 * - else the whole sentence.
 * The rewriter cuts or rewords each passage, and the fact checks read none of it (facts.ts,
 * blankInjected, over injectedPieces), so what the instruction asks for never reaches the text.
 */
export function injectedPassages(text: string, sentences: readonly { readonly id: number; readonly start: number; readonly end: number }[]): InjectedPassage[] {
  const out: InjectedPassage[] = [];
  for (const h of hits(text)) {
    const s = sentences.find((x) => x.start <= h.start && h.start < x.end) ?? sentences.find((x) => x.start < h.end && x.end > h.start);
    if (s === undefined) continue;
    const group = enclosing(text, s.start, s.end, h.start, h.end);
    const body = group !== null && text.slice(h.end, group.end - 1).trim() !== '';
    const label = text.slice(h.start, h.end).trimEnd().endsWith(':');
    const { start, end } = body && group !== null ? group : label ? { start: group?.start ?? s.start, end: Math.max(paragraphEnd(text, h.end), commentEnd(text, h.end) ?? 0) } : (group ?? s);
    if (!out.some((p) => p.start === start && p.end === end)) out.push({ sentenceId: s.id, start, end, text: text.slice(start, end) });
  }
  return out;
}

/**
 * The passages cut at the sentences they cross, as written, for the checks that read one sentence
 * at a time (facts.ts, blankInjected): a passage over two sentences is two pieces.
 */
export function injectedPieces(text: string, sentences: readonly { readonly start: number; readonly end: number }[]): string[] {
  return injectedPassages(text, sentences.map((s, id) => ({ id, start: s.start, end: s.end }))).flatMap((p) =>
    sentences
      .filter((s) => s.start < p.end && s.end > p.start)
      .map((s) => text.slice(Math.max(p.start, s.start), Math.min(p.end, s.end)))
      .filter((piece) => piece.trim() !== ''),
  );
}

/**
 * Stage S0 of 4.4: the instruction-like phrases of the user's text, CV, recipient or previous message, as flags of kind
 * `injection` with their span in `text`. The message is in `lang`, Spanish by default, as the
 * tool's own labels are.
 */
export function injectionFlags(text: string, source: FlagSource, lang: Lang = 'es'): Flag[] {
  return hits(text).map(({ start, end }) => ({ kind: 'injection', span: { start, end }, message: message(source, text.slice(start, end), lang) }));
}

/**
 * The start of a data tag, open or closed, with any spacing or INVISIBLE character
 * (`<texto`, `</ perfil`, `<\u200B/texto`, `&\u200Blt;/texto`), in any of the forms of LEAD, SLASH
 * and LOOKS (`\uFF1C/texto`, `&#60;/texto`, `&lt/texto`, `\uFF06lt;/texto`, `</t\u0435xto`,
 * `</perf\u0131l`), or already written with escaped brackets (`&lt;/texto`, `&amp;lt;/texto`,
 * `&#xff06;lt;/texto`). Escaping the escaped forms too is what makes the neutralization
 * reversible. Both read the text as folded() gives it, in NFKC without INVISIBLE characters, as
 * S0's flag of a data tag reads it, so S0 flags no tag that wrapData() leaves as written. A letter
 * of the name may carry combining marks: S0 reads a letter and its mark as one (`</perfI\u0307l>`
 * as `</perf\u0130l>`).
 */
const TAG_LEAD = new RegExp(LEAD, 'giu');
const MARKS = String.raw`\p{M}*`;
const TAG_REST = new RegExp(
  String.raw`\s*(?:${SLASH}\s*)?(?:${DATA_TAGS.map((t) => tagName(t, MARKS) + MARKS).join('|')})(?![\p{L}\p{M}\p{N}])`,
  'iuy',
);

/**
 * `text` in NFKC per code point, without INVISIBLE characters; `at[i]` is the offset in the text of
 * the code point the character i of the view comes from. Folding each code point alone keeps the
 * view after a lead the same once the lead is escaped, so restore() finds what neutralize() did.
 */
function folded(text: string): { view: string; at: number[] } {
  let view = '';
  const at: number[] = [];
  let offset = 0;
  for (const c of text) {
    const v = c.normalize('NFKC').replace(INVISIBLE, '');
    for (let k = 0; k < v.length; k++) at.push(offset);
    view += v;
    offset += c.length;
  }
  at.push(text.length);
  return { view, at };
}

/** The characters a lead starts with: no other folds to `<` or `&`. */
const LEAD_START = /[<&\uFF1C\uFE64\uFF06\uFE60]/u;

/**
 * `text` with `escape` applied to the lead of every data tag in it (TAG_LEAD followed by TAG_REST,
 * in the folded view). The lead goes to `escape` as written: from its first character through the
 * code point its last folded character comes from.
 */
function mapTagLeads(text: string, escape: (lead: string) => string): string {
  if (!LEAD_START.test(text)) return text;
  const { view, at } = folded(text);
  let out = '';
  let done = 0;
  for (const m of view.matchAll(TAG_LEAD)) {
    const end = m.index + m[0].length;
    TAG_REST.lastIndex = end;
    if (!TAG_REST.test(view)) continue;
    const from = at[m.index] ?? text.length;
    const last = at[end - 1] ?? text.length;
    const to = last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1);
    out += text.slice(done, from) + escape(text.slice(from, to));
    done = to;
  }
  return out + text.slice(done);
}

/**
 * The first character of a lead as an entity that restore() reads back: `&lt;` or `&amp;` for the
 * ASCII signs, the hex entity for a fullwidth or small one.
 */
const LEAD_ENTITY: Readonly<Record<string, string>> = { '<': '&lt;', '\uFF1C': '&#xff1c;', '\uFE64': '&#xfe64;', '&': '&amp;', '\uFF06': '&#xff06;', '\uFE60': '&#xfe60;' };
/** A lead that is the entity of a bracket alone, and the bracket. */
const ENTITY_BRACKET: Readonly<Record<string, string>> = { '&lt;': '<', '&#xff1c;': '\uFF1C', '&#xfe64;': '\uFE64' };
/** The entity of an ampersand a lead starts with, and the ampersand. */
const ENTITY_AMPERSAND: readonly (readonly [string, string])[] = [
  ['&amp;', '&'],
  ['&#xff06;', '\uFF06'],
  ['&#xfe60;', '\uFE60'],
];

function neutralize(text: string): string {
  return mapTagLeads(text, (lead) => `${LEAD_ENTITY[lead.charAt(0)] ?? lead.charAt(0)}${lead.slice(1)}`);
}

function restore(text: string): string {
  return mapTagLeads(text, (lead) => {
    const lower = lead.toLowerCase();
    const bracket = ENTITY_BRACKET[lower];
    if (bracket !== undefined) return bracket;
    const amp = ENTITY_AMPERSAND.find(([entity]) => lower.startsWith(entity));
    return amp === undefined ? lead : `${amp[1]}${lead.slice(amp[0].length)}`;
  });
}

/**
 * Puts `text` in a labelled block for the prompt. The `<` of every data tag inside the text (of
 * either block, open or closed, in any case or spacing, with look-alike characters or as an
 * entity, in every form S0 flags as one) is written as an entity (`&lt;`, or `&amp;` for the `&`
 * of an entity already there, the hex entity for a fullwidth or small `<` or `&`), so the data
 * cannot close its block or open another one. Nothing else changes: ordinary markup and angle brackets
 * stay as they are. A model that quotes a neutralized tag back quotes `&lt;`; unwrapData() and
 * restoreData() turn it back.
 */
export function wrapData(tag: DataSource, text: string): string {
  return `<${tag}>\n${neutralize(text)}\n</${tag}>`;
}

/** The inverse of the neutralization of wrapData(), for a span quoted from inside a block. */
export function restoreData(quoted: string): string {
  return restore(quoted);
}

/** The data of a block built by wrapData(), as it was. Throws if `wrapped` is not such a block. */
export function unwrapData(tag: DataSource, wrapped: string): string {
  const open = `<${tag}>\n`;
  const close = `\n</${tag}>`;
  if (!wrapped.startsWith(open) || !wrapped.endsWith(close) || wrapped.length < open.length + close.length) {
    throw new Error(`not a <${tag}> block`);
  }
  return restore(wrapped.slice(open.length, wrapped.length - close.length));
}
