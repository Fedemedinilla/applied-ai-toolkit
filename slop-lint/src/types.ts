/** Language of the text being linted. */
export type Lang = 'en' | 'es';

/** Language a rule applies to. */
export type RuleLang = Lang | 'both';

/**
 * 1: banned. Any hit is a failure and makes the CLI exit non-zero.
 * 2: budgeted. Hits are tolerated up to a budget (0 when not set), then reported.
 * 3: context word. Ignored when the sentence has an anchor; otherwise it joins the Tier 2 budget.
 */
export type Level = 1 | 2 | 3;

export type Severity = 'disqualify' | 'high' | 'medium' | 'low';

/**
 * Evidence tags as the research report uses them:
 * MEDIDO measured with a primary source, NORMA normative reference (RAE, style manuals),
 * REPORTADO press, blogs or unaudited surveys, CONSENSO editors' common practice,
 * SÍNTESIS the researcher's own conclusion.
 */
export type Evidence = 'MEDIDO' | 'NORMA' | 'REPORTADO' | 'CONSENSO' | 'SÍNTESIS';

export interface Source {
  evidence: readonly Evidence[];
  /** Where the evidence comes from, as the report cites it. */
  ref: string;
  /** Section of the research report that defines the rule. */
  section: string;
}

export interface Example {
  lang: Lang;
  /** Text the rule must flag. */
  fire: string;
  /** A near-miss the rule must leave alone. */
  pass: string;
  /** The earlier message, for a rule that compares the text with it (SEG-03). */
  previous?: string;
}

interface RuleBase {
  /** Catalog id from the report (sections 5 and 13). LEX-07, LEX-08 and MED-01 are added here: the report gives those rules without an id. */
  id: string;
  name: string;
  lang: RuleLang;
  level: Level;
  severity: Severity;
  message: string;
  suggestion: string;
  source: Source;
  /** What this implementation changes from the report's regex or threshold, and why. */
  deviation?: string;
  /** Known false positives. */
  falsePositives?: string;
  /**
   * Only meaningful in plain text, where Markdown syntax is shown as typed.
   * Skipped when lint() reads the input as Markdown.
   */
  plainTextOnly?: boolean;
}

export interface PatternRule extends RuleBase {
  kind: 'pattern';
  /** Regex source per language. A 'both' rule may still use one source per language. */
  patterns: Partial<Record<Lang, string>>;
  /**
   * Alternatives that only count in the last two prose sentences, where a closing
   * formula lives ("Overall," in the middle of a letter is an ordinary opener).
   */
  closingPatterns?: Partial<Record<Lang, string>>;
  /** Always contains g and u. Lexical rules use giu; formatting rules drop i when case matters. */
  flags: string;
  /** Level 2: hits tolerated before findings start. Defaults to 0. */
  budget?: number;
  /** Shares the Tier 2 budget (2 per text, no word repeated) instead of a budget of its own. */
  tier2Pool?: boolean;
  /** Not reported when the sentence holds an anchor (number, tool, proper noun, year). */
  anchorExempt?: boolean;
  /** Not reported inside double quotes or «angle quotes». */
  quoteExempt?: boolean;
  /** Only tested against the start of each sentence. */
  sentenceStart?: boolean;
  /**
   * Regex source, starting with ^, for what comes before the place the rule reads: the rule then
   * matches only on the rest of that line. A lookbehind in each pattern would say the same, but it
   * walks back to the start of the line from every word of it.
   */
  after?: string;
  /**
   * Alternatives whose source is weaker than the rule's own, reported at a lower severity. They
   * belong to the rule: same id, level, budget and place in the Tier 2 pool. A setting that changes
   * the rule's severity, from a genre profile or a config file, changes theirs too.
   */
  weaker?: WeakerPatterns;
  examples: readonly Example[];
}

export interface WeakerPatterns {
  /** What the alternatives match, for the README table. */
  label: string;
  patterns: Partial<Record<Lang, string>>;
  severity: Severity;
  source: Source;
}

export interface StructuralRule extends RuleBase {
  kind: 'structural';
  /** The threshold the check applies, in words, as the report states it. */
  threshold: string;
  examples: readonly Example[];
}

export type Rule = PatternRule | StructuralRule;

export interface Finding {
  ruleId: string;
  level: Level;
  severity: Severity;
  /** UTF-16 offsets into the input, as String.prototype.slice takes them. */
  start: number;
  end: number;
  /** 1-based. */
  line: number;
  /** 1-based, in UTF-16 code units. */
  column: number;
  match: string;
  message: string;
  suggestion: string;
  /** Why a budgeted hit was reported, or the measured value for a structural check. */
  detail?: string;
}

/** A finding that an inline directive suppressed, with the place of that directive. */
export interface SuppressedFinding extends Finding {
  suppressedBy: {
    /** 1-based position of the directive comment. */
    line: number;
    column: number;
    /** The text after the colon in the directive, when it gives one. */
    reason?: string;
  };
}

/** How lint() honors the inline directives of Markdown mode. */
export interface SuppressionOptions {
  /**
   * Lets a directive suppress a rule whose severity is disqualify. False when left out: such a
   * rule sets the score to 0 because the text cannot be sent as it is, and a comment written
   * next to the text, by its author or by the model that wrote it, is the wrong place to decide
   * otherwise. The config file is the right one.
   */
  allowDisqualify?: boolean;
  /** False refuses the directives without a rule id, which hide a span from every rule. True when left out. */
  mask?: boolean;
}

/** How lint() reads its input. */
export type Format = 'text' | 'markdown';

/**
 * The kind of text being linted. Each genre has a profile in genres.ts that turns rules off,
 * changes their level, severity or budget, and sets the structural thresholds. 'cover-letter'
 * is the default and its profile is the catalog as it is. 'doc' is an internal document, such as a
 * design or a report. A profile is experimental until it meets the false-positive threshold of
 * genres.ts (EXPERIMENTAL_EXIT) and no decision holds it (HELD_EXPERIMENTAL).
 */
export type Genre = 'cover-letter' | 'email' | 'follow-up' | 'whatsapp' | 'doc';

/** The Spanish variety the text is written in. REG-01 reads it; English ignores it. */
export type Variety = 'rioplatense' | 'neutral';

/** What a genre profile does to one rule: 'off' removes it; an object changes its level, severity or pattern budget. */
export type GenreSetting = 'off' | { level?: Level; severity?: Severity; budget?: number };

export interface LintOptions {
  lang: Lang;
  /**
   * 'text' (the default) lints the input as typed. 'markdown' first removes code,
   * tables, HTML comments, link URLs and block markers, honors the slop-lint-disable
   * directives, and skips the plainTextOnly rules. Offsets point into the input either way.
   */
  format?: Format;
  /**
   * Extra anchor terms, usually tool and company names taken from the CV
   * (for example "pandas" or "dbt", which are written in lowercase).
   */
  anchors?: readonly string[];
  /**
   * The rules to apply, in order. The catalog (RULES) when left out. A config file's settings
   * arrive this way: settingsFor() in config.ts drops the rules set to "off", changes levels
   * and severities, and adds the custom rules after the catalog's.
   */
  rules?: readonly Rule[];
  /** Only read in Markdown mode; plain text has no inline directives. */
  suppressions?: SuppressionOptions;
  /**
   * 'cover-letter' when left out. The genre's profile applies to the catalog only when `rules`
   * is left out; a caller's own list is used as given, and the genre then brings its thresholds,
   * its Tier 2 budget and its messages.
   */
  genre?: Genre;
  /**
   * Spanish only. Set, REG-01 flags every verb form of the other register (tuteo in a
   * rioplatense text, voseo in a neutral one). Left out, REG-01 flags the minority register.
   */
  variety?: Variety;
  /** The text of the earlier message, for a follow-up. Only the rules that compare with it read it. */
  previous?: string;
}

export interface LintStats {
  words: number;
  sentences: number;
  /** Sentences that end in . ! ? and have at least 3 words; salutations and signatures are left out. */
  proseSentences: number;
  meanSentenceLength: number | null;
  /** Standard deviation over mean of words per prose sentence; null under 2 sentences. */
  sentenceLengthCV: number | null;
  emDashes: number;
  anchors: number;
  /** Tier 2 words plus Tier 3 words without an anchor. */
  tier2Used: number;
  tier2Budget: number;
}

export interface LintResult {
  lang: Lang;
  findings: Finding[];
  /** True when no level 1 rule fired. */
  passesTier1: boolean;
  /** True when a rule with severity 'disqualify' fired. */
  disqualified: boolean;
  /**
   * The "absence of slop" dimension of the report's rubric (section 10): 15 points,
   * minus 3 per high finding, 1.5 per medium and 0.5 per low; 0 with 3 or more high
   * findings or with a disqualifying one.
   */
  score: { points: number; max: 15 };
  stats: LintStats;
  /**
   * Findings that an inline directive suppressed, in reading order. They are not in `findings`
   * and do not count for `passesTier1`, `disqualified` or `score`. The key is present only
   * when at least one finding was suppressed, so a result without directives keeps its shape.
   */
  suppressed?: SuppressedFinding[];
  /**
   * Directives that are unused (SUP-01), refused (SUP-02) or invalid (SUP-03), each at the
   * position of its comment. They are not prose findings: they are not in `findings` and cost
   * no points. The key is present only when there is at least one.
   */
  directiveProblems?: Finding[];
  /** Present only when the genre is not 'cover-letter'. */
  genre?: Genre;
  /** Present only when a variety was given. */
  variety?: Variety;
}
