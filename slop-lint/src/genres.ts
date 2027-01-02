/**
 * Genre profiles: what each kind of text changes from the catalog, in one table, so the 52 rules
 * in rules.ts stay as they are and every per-genre choice is reviewed in one place.
 *
 * The cover-letter profile is the catalog with today's thresholds; test/genres.test.ts checks it
 * against the constants in structural.ts and rules.ts so the two cannot drift apart. A small
 * labelled set measures the false positives of the other three (research/genre-eval-report.md), and a
 * profile leaves experimental when it meets EXPERIMENTAL_EXIT (design decision D3). Follow-up meets it;
 * email does not yet, and whatsapp is held until its set is larger. A number a profile leaves at the
 * cover-letter value is still a default, not a calibrated choice.
 */
import { messageFor } from './messages.ts';
import { ruleById } from './rules.ts';
import type { StructuralThresholds } from './structural.ts';
import type { Genre, GenreSetting, PatternRule, Rule } from './types.ts';

/**
 * D3, decided by the maintainer on 4 December 2026: a profile leaves experimental when the labelled
 * set shows no level 1 finding on its human texts and at most this share of its human sentences
 * reported at level 2. The rules that judge the whole text (ESP-02, EST-11, OFI-01) are level 2 and
 * never fail a run, so they are tracked apart and do not count. test/genre-threshold.test.ts checks
 * every profile's flag against the set.
 */
export const EXPERIMENTAL_EXIT = { maxLevel2FalsePositiveRate: 0.02 } as const;

/** Profiles kept experimental by decision although they meet the threshold, with the reason. */
export const HELD_EXPERIMENTAL: Readonly<Partial<Record<Genre, string>>> = {
  whatsapp: 'its human sentences cannot yet rule out a 2 % rate in each language; that takes 149 per language (D3, 4 December 2026)',
};

export interface GenreProfile {
  /** Per rule id. A rule left out keeps its catalog setting. */
  rules: Readonly<Partial<Record<string, GenreSetting>>>;
  /**
   * Catalog rules this genre runs as several rules, by the catalog id. The first part keeps the
   * id; a config setting for that id applies to every part, except a part whose own id the config
   * also sets (SPLIT_PART_IDS).
   */
  splits?: Readonly<Partial<Record<string, readonly Rule[]>>>;
  /** Rules of GENRE_RULES this genre runs, after the catalog's. A config setting for their id applies. */
  adds?: readonly Rule[];
  /** The shared Tier 2 budget per text. */
  tier2Budget: number;
  thresholds: StructuralThresholds;
  /** True until the profile meets EXPERIMENTAL_EXIT on the labelled set, or while HELD_EXPERIMENTAL holds it (design decision D3). */
  experimental: boolean;
}

export const GENRES: readonly Genre[] = ['cover-letter', 'email', 'follow-up', 'whatsapp', 'doc'];

export const DEFAULT_GENRE: Genre = 'cover-letter';

const COVER_LETTER: GenreProfile = {
  rules: {},
  tier2Budget: 2,
  thresholds: {
    longSentence: { en: 35, es: 40 },
    minSentencesForRhythm: 8,
    minRhythmCV: 0.25,
    wordsPerAnchor: 35,
    wordsPerNominalization: 12,
    minWordsForNominalization: 24,
    colonBudget: 2,
    asideBudget: 1,
    emDashBudget: 1,
    menteBudget: 2,
    openingMarksFollowText: false,
  },
  experimental: false,
};

/** The rules every new genre turns off: an early question is usually the request, and a gap apology is a letter's. */
const NOT_A_LETTER: Readonly<Record<string, GenreSetting>> = {
  'EST-06': 'off',
  'CAR-03': 'off',
};

const FMT_01 = ruleById('FMT-01');

/** The rules of GENRE_RULES that email and follow-up run. */
const MAIL_RULES: readonly Rule[] = ['MAIL-01', 'MAIL-02', 'MAIL-03', 'MAIL-04', 'MAIL-05'].map(ruleById);
const MARKUP = String.raw`\*\*[^*\n]+\*\*|__[^_\n]+__|^#{1,6}[ \t]`;
const LIST_ITEM = String.raw`^[ \t]*(?:[-*•]|\d+[.)])[ \t]+`;
/**
 * From the end of an item's marker to the start of the next line that is not part of the item:
 * the rest of its line, the indented lines it wraps onto, and blank lines. `\r` is allowed so
 * that CRLF text reads the same. The marker takes every space after it, so a run of them is read once.
 */
const ITEM_REST = String.raw`(?![ \t])[^\n]*\n(?:(?!${LIST_ITEM})[ \t]+\S[^\n]*\n)*(?:[ \t]*\r?\n)*`;
/** From the end of an item's marker on: the rest of the item and the next item's marker. */
const NEXT_ITEM = String.raw`${ITEM_REST}${LIST_ITEM}`;
/**
 * The first item of a list (a list item whose line does not follow another item, its wrapped lines
 * and blank lines aside)
 * that the short-list cut reports: a list of one item, or of four or
 * more. A list of two or three passes (T-11, decided by the maintainer on 9 December 2026). The
 * Australian Government Style Manual, "Lists" (https://www.stylemanual.gov.au/structuring-content/lists,
 * copied by hand on 9 December 2026) says "Don't use a list if you have only one item" (NORMA) and
 * "If you list more than 3 items in a sentence, consider breaking the sentence into a fragment list":
 * up to three items read as well in a sentence. Reporting from four on is our reading (SÍNTESIS).
 * The first lookahead lets the lookbehind run only at an item, not at every character, which
 * kept the regex linear: without it, 20,000 blank lines took 4 seconds.
 */
export const LIST_OUTSIDE_THE_CUT = String.raw`(?=${LIST_ITEM})(?<!${LIST_ITEM}${ITEM_REST})(?=${LIST_ITEM}(?![ \t])(?!${NEXT_ITEM})|${LIST_ITEM}(?:${NEXT_ITEM}){3})${LIST_ITEM}`;

/**
 * A mail can hold a short list, so in email and follow-up FMT-01 keeps bold and headings at
 * level 1 and its lists become FMT-01-LIST at level 2, reported once, at the first item: a list
 * is one choice, and counting each line made one human list three false positives (D3 review,
 * 4 December 2026). A list of two or three items is not reported (LIST_OUTSIDE_THE_CUT). The markup part and the catalog's list alternative joined are the catalog
 * pattern, which test/genres.test.ts checks.
 */
const FMT_01_IN_A_MAIL: readonly Rule[] =
  FMT_01.kind === 'pattern'
    ? [
        { ...FMT_01, patterns: { en: MARKUP, es: MARKUP }, examples: [{ lang: 'en', fire: 'I use **Python** daily.', pass: 'I use Python daily.' }] },
        {
          ...FMT_01,
          id: 'FMT-01-LIST',
          name: 'List in a plain-text mail',
          level: 2,
          severity: 'medium',
          patterns: { en: LIST_OUTSIDE_THE_CUT, es: LIST_OUTSIDE_THE_CUT },
          message: 'List of one item, or of four or more, in a plain-text mail, reported once at its first item. One item is not a list, and a long one reads as a report.',
          suggestion: 'Write one item as a sentence; keep a list to two or three items.',
          examples: [{ lang: 'es', fire: '- Power BI\n- SQL\n- Python\n- dbt', pass: '- Power BI\n- SQL' }],
        },
      ]
    : [FMT_01];

/**
 * The evidence tags of the report, which an internal document writes in brackets to say how a claim
 * is known, and the mark for a claim not yet checked. They are labels, not slots to fill. A tag
 * joined to another by a slash ("[NORMA/REPORTADO]") never looked like a placeholder.
 */
export const EVIDENCE_TAGS: readonly string[] = ['MEDIDO', 'REPORTADO', 'CONSENSO', 'SÍNTESIS', 'NORMA', 'SIN VERIFICAR'];

/** A rule with a lookahead or lookbehind added to the pattern of each language. */
function narrowed(rule: Rule, wrap: (pattern: string) => string): Rule {
  if (rule.kind !== 'pattern') throw new Error(`${rule.id}: only a pattern rule can be narrowed`);
  return { ...rule, patterns: Object.fromEntries(Object.entries(rule.patterns).map(([lang, pattern]) => [lang, wrap(pattern)])) };
}

/** FMT-04 in a document: every placeholder still counts, an evidence tag does not (D19). */
const FMT_04_IN_A_DOC = narrowed(ruleById('FMT-04'), (pattern) => `(?!\\[(?:${EVIDENCE_TAGS.join('|')})\\])(?:${pattern})`);

/**
 * The noun "clave" (a password, an API key, a key in a JSON file) after an article or another
 * determiner, a whole word, across any whitespace. LEX-02 is after the adjective ("un punto clave",
 * "una regla clave"); a document names keys.
 */
const KEY_NOUN = String.raw`(?<!(?<![\p{L}])(?:la|las|una|unas|esa|esas|esta|estas|cada|otra|otras|su|sus|nueva|sin)\s+)claves?`;
const LEX_02_IN_A_DOC = narrowed(ruleById('LEX-02'), (pattern) => {
  const word = String.raw`(?<!palabras? )claves?`;
  if (!pattern.includes(word)) throw new Error('LEX-02: the pattern no longer holds the word "clave" as genres.ts expects');
  return pattern.replace(word, `(?<!palabras? )${KEY_NOUN}`);
});

export const GENRE_PROFILES: Readonly<Record<Genre, GenreProfile>> = {
  'cover-letter': COVER_LETTER,
  email: {
    // A mail is short and each sentence is as long as what it says, so a flat rhythm says little. EST-11
    // was right on no mail of the labelled set and wrong on 2 of the 14 human ones (D3 audit, 4 December 2026).
    rules: { ...NOT_A_LETTER, 'EST-09': { severity: 'low' }, 'EST-11': 'off' },
    splits: { 'FMT-01': FMT_01_IN_A_MAIL },
    adds: MAIL_RULES,
    tier2Budget: COVER_LETTER.tier2Budget,
    thresholds: COVER_LETTER.thresholds,
    experimental: false,
  },
  'follow-up': {
    // Quoting the earlier message is what a follow-up is for, so process narration is off.
    rules: { ...NOT_A_LETTER, 'EST-09': 'off', 'EST-11': 'off' },
    splits: { 'FMT-01': FMT_01_IN_A_MAIL },
    adds: [...MAIL_RULES, ruleById('SEG-01'), ruleById('SEG-02'), ruleById('SEG-03')],
    tier2Budget: COVER_LETTER.tier2Budget,
    thresholds: COVER_LETTER.thresholds,
    experimental: false,
  },
  whatsapp: {
    rules: {
      ...NOT_A_LETTER,
      // A chat has almost no anchors, so the rules that ask for them are off.
      'LEX-07': 'off',
      'LEX-08': 'off',
      'OFI-01': 'off',
      'ESP-02': 'off',
      'EST-05': 'off',
      'RET-01': 'off',
      'EST-09': { severity: 'low' },
      'EST-11': 'off',
      // FMT-01 and FMT-02 are off as findings; WA-01 reports the Markdown WhatsApp does not format (`**` and `#`), and WA-03 emoji used as bullets.
      'FMT-01': 'off',
      'FMT-02': 'off',
      'ORT-02': 'off',
      'SIN-05': { severity: 'low' },
      'SIN-06': { severity: 'low' },
      'SIN-07': { severity: 'low' },
      'SIN-08': { severity: 'low' },
      'SIN-11': { severity: 'low' },
      // A chat types days, months and languages in lowercase whoever writes it: in MultiWOZ, native
      // speakers wrote "starting sunday". Off, as ORT-02 is.
      'SIN-EN-06': 'off',
      // "actually" and "eventually" are everyday chat words, most often in their English sense:
      // MultiWOZ's writers used "actually" that way. A false friend in a chat costs little.
      'SIN-EN-01': 'off',
      // REG-01 keeps its default severity, high: a voseo and tuteo mix is flagged without voiding the message.
    },
    // A mail's stock formula, or a sales slogan, is further out of place in a chat.
    adds: [ruleById('MAIL-04'), ruleById('MAIL-05'), ruleById('WA-01'), ruleById('WA-03')],
    tier2Budget: COVER_LETTER.tier2Budget,
    thresholds: { ...COVER_LETTER.thresholds, openingMarksFollowText: true },
    experimental: true,
  },
  doc: {
    // An internal document: a design, a report, a handoff. Design decision D19 (4 December 2026)
    // found FMT-04, LEX-02, ORT-02 and FMT-05 wrong on one; test/doc-genre.test.ts pins each choice.
    rules: {
      ...NOT_A_LETTER,
      // A document is formatted text: its headings, bold and lists are its structure. Lint it with
      // --format markdown to leave its code and tables out too.
      'FMT-01': 'off',
      // A colon introduces a list, a definition or a label in a document, so a budget of two per
      // text says nothing. Over the 73 files of `npm run lint:docs` on 9 December 2026 it made 69 of
      // the 96 findings, all on docs that pass the run.
      'FMT-05': 'off',
      // Straight quotes in a Spanish document quote a key, a flag or a string as written. A letter's
      // typography is not a document's.
      'ORT-02': 'off',
      // A report says how it got to a result: "after reviewing the logs" is its method, not an escort.
      'EST-09': 'off',
    },
    splits: { 'FMT-04': [FMT_04_IN_A_DOC], 'LEX-02': [LEX_02_IN_A_DOC] },
    tier2Budget: COVER_LETTER.tier2Budget,
    thresholds: COVER_LETTER.thresholds,
    experimental: true,
  },
};

/**
 * The ids of the parts a genre adds when it splits a catalog rule, such as FMT-01-LIST. A config
 * may name them under ruleSettings; in a genre that does not split the rule they change nothing.
 */
export const SPLIT_PART_IDS: readonly string[] = [
  ...new Set(Object.values(GENRE_PROFILES).flatMap((p) => Object.entries(p.splits ?? {}).flatMap(([id, parts]) => (parts ?? []).map((r) => r.id).filter((partId) => partId !== id)))),
];

export function isGenre(value: unknown): value is Genre {
  return typeof value === 'string' && (GENRES as readonly string[]).includes(value);
}

/** One rule with a genre setting applied; undefined when the setting turns it off. Exported for tests. */
export function applySetting(rule: Rule, setting: GenreSetting | undefined): Rule | undefined {
  if (setting === 'off') return undefined;
  if (setting === undefined) return rule;
  const changed = { ...rule, level: setting.level ?? rule.level, severity: setting.severity ?? rule.severity };
  if (changed.kind !== 'pattern') return changed;
  const weaker = changed.weaker && setting.severity !== undefined ? { weaker: { ...changed.weaker, severity: setting.severity } } : {};
  return { ...changed, ...weaker, ...(setting.budget === undefined ? {} : { budget: setting.budget }) };
}

/** The rules a catalog rule runs as in this genre: itself, or its parts when the profile splits it. */
export function splitRule(rule: Rule, genre: Genre = DEFAULT_GENRE): readonly Rule[] {
  return GENRE_PROFILES[genre].splits?.[rule.id] ?? [rule];
}

/** The rules a genre runs on top of the catalog, from GENRE_RULES. None for a cover letter. */
export function addedRules(genre: Genre = DEFAULT_GENRE): readonly Rule[] {
  return GENRE_PROFILES[genre].adds ?? [];
}

/**
 * The rules with a genre's profile applied: the ones set to "off" dropped, the others cloned with
 * the profile's level, severity, budget and message, and the genre's own rules (addedRules) after
 * them unless the list already holds their id. Structural budgets are not set here; they travel in
 * the profile's thresholds. A rule the profile does not name is returned as it is, so
 * 'cover-letter' returns the same rule objects.
 */
export function resolveRules(rules: readonly Rule[], genre: Genre = DEFAULT_GENRE): Rule[] {
  const profile = GENRE_PROFILES[genre];
  const ids = new Set(rules.map((r) => r.id));
  return [...rules, ...addedRules(genre).filter((r) => !ids.has(r.id))].flatMap((rule) =>
    splitRule(rule, genre).flatMap((part) => {
      const applied = applySetting(part, profile.rules[part.id] ?? profile.rules[rule.id]);
      if (applied === undefined) return [];
      const message = messageFor(applied, genre);
      return [message === applied.message ? applied : { ...applied, message }];
    }),
  );
}

export interface GenreGuess {
  genre: Genre;
  confidence: 'high' | 'low';
  /** The signals seen, in the order they were checked. */
  signals: string[];
}

const SUBJECT = /^(?:asunto|subject)\s*:/imu;
// Only phrases that point back to a message: a bare "follow up" is something a cover letter promises too.
const PREVIOUS = /\b(?:te escribí el|le escribí el|te escribí la semana|I wrote to you on|following up on (?:my|our)|as I mentioned in my (?:last|previous)|retomo (?:el|mi) (?:mail|mensaje))|^(?:asunto|subject)\s*:\s*(?:re|rv)\s*:/imu;
const GREETING = /^(?:hola|estimad[oa]s?|buen(?:os|as) (?:días|tardes|noches)|dear|hi|hello)\b[^\n]{0,40}[,:]?\s*$/imu;
const SIGN_OFF = /^(?:saludos(?: cordiales)?|un saludo|atentamente|gracias|best(?: regards)?|regards|kind regards|thanks|cheers),?\s*$/imu;
const EMOJI = /(?![©®™])\p{Extended_Pictographic}/u;

/**
 * A guess at the genre, from the subject line, a reference to an earlier message, the greeting
 * and sign-off of a mail, the length, emoji and lines that end without a period. lint() never
 * calls it: a wrong guess would turn rules off without a word, so the genre stays explicit and
 * this is for `--genre auto` and for tools that show the guess and ask.
 */
export function guessGenre(text: string): GenreGuess {
  return guessGenreWith(text, GUESS_CUTS);
}

/**
 * The genre `--genre auto` lints a text as: a sure guess as it is, a low whatsapp guess as whatsapp,
 * and any other low guess as a cover letter. A wrong whatsapp guess turns off rules a letter needs,
 * but whatsapp is only ever guessed for a short text, where a letter's rules say little; a wrong
 * email or follow-up guess on a long letter would cost more.
 */
export function autoGenre(guess: GenreGuess): Genre {
  return guess.confidence === 'high' || guess.genre === 'whatsapp' ? guess.genre : DEFAULT_GENRE;
}

/** The word counts guessGenre cuts at. Not calibrated: scripts/genre-eval.ts measures them on the labelled set. */
export interface GuessCuts {
  /** Under this many words a text can be a chat message. */
  shortWords: number;
  /** Under this many words a text with a greeting and a sign-off reads as a mail, not a letter. */
  mailWords: number;
}

export const GUESS_CUTS: Readonly<GuessCuts> = { shortWords: 60, mailWords: 150 };

/** guessGenre with other cuts, so scripts/genre-eval.ts can compare them. Not part of the package entry. */
export function guessGenreWith(text: string, cuts: Readonly<GuessCuts>): GenreGuess {
  const signals: string[] = [];
  const wordCount = text.split(/\s+/u).filter(Boolean).length;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const subject = SUBJECT.test(text);
  if (subject) signals.push('subject line');
  const previous = PREVIOUS.test(text);
  if (previous) signals.push('reference to an earlier message');
  const greeting = GREETING.test(text);
  if (greeting) signals.push('greeting');
  const signOff = SIGN_OFF.test(text);
  if (signOff) signals.push('mail sign-off');
  const emoji = EMOJI.test(text);
  if (emoji) signals.push('emoji');
  const unpunctuated = lines.filter((l) => !/[.!?:…]$/u.test(l)).length;
  const chatLines = lines.length > 0 && unpunctuated * 2 > lines.length;
  if (chatLines) signals.push('lines without a closing period');
  const short = wordCount < cuts.shortWords;
  if (short) signals.push(`${wordCount} words`);

  // A letter can mention an earlier application too, so a long text needs a subject line to be sure.
  if (previous) return { genre: 'follow-up', confidence: subject || ((greeting || signOff) && wordCount < cuts.mailWords) ? 'high' : 'low', signals };
  if (subject) return { genre: 'email', confidence: 'high', signals };
  if (short && (emoji || chatLines) && !signOff) return { genre: 'whatsapp', confidence: emoji && chatLines ? 'high' : 'low', signals };
  // A short text with no mark of a mail is a chat more often than a letter: in the labelled set, every
  // such text is a WhatsApp turn. One sentence is thin evidence, so the guess stays low (§5 point 2 of
  // the toolkit plan, option 2, 9 December 2026), and autoGenre() still uses it.
  // An empty text says nothing of its genre, so it stays a cover letter.
  if (short && wordCount > 0 && !greeting && !signOff) return { genre: 'whatsapp', confidence: 'low', signals };
  // A cover letter has a greeting and a sign-off too; it is longer than most mails.
  if (greeting && signOff && wordCount < cuts.mailWords) return { genre: 'email', confidence: 'low', signals };
  return { genre: DEFAULT_GENRE, confidence: wordCount >= cuts.mailWords && !emoji ? 'high' : 'low', signals };
}
