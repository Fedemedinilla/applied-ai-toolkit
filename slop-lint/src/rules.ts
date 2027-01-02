import { B, E, wordList } from './regex.ts';
import { NUMBER_WORDS } from './text.ts';
import type { PatternRule, Rule, StructuralRule } from './types.ts';

/**
 * The rule catalog. Every rule keeps the id, threshold, severity, evidence tag and
 * source of the research report (sections 12 and 13). Levels follow the report's
 * columns: a rule with threshold 0 and severity "disqualify" or "high" is level 1;
 * anything with a budget, or with medium or low severity, is level 2; the Tier 3
 * context lists of section 12 are level 3.
 *
 * Regexes are ECMAScript sources compiled with the flags in each rule. The report's
 * \b boundaries were replaced with Unicode-aware lookarounds (see regex.ts), which is
 * a fix as well as a style change: several of its Spanish patterns could not match
 * words that end in an accented vowel.
 */

/**
 * FMT-04's bracket branch: a capital first, then letters and underscores, up to five
 * words, 40 characters at most. "[Company Name]" and "[Nombre de la empresa]" match;
 * "[sic]", "[2023]", "[12]" and "[pandas, numpy]" do not. The braces branch stops at the next
 * "{{", so a run of braces is not read to the end of the line from each one.
 */
const PLACEHOLDER = String.raw`\[(?=[^\]\n]{2,40}\])\p{Lu}[\p{L}_]*(?: [\p{L}_]+){0,4}\]|\{\{(?:(?!\{\{[^}])[^}\n])+\}\}`;

/** The list itself. The title without the namespace holds an article about the list. */
const WIKI = 'Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing)';
/** ORT-05's source today: the list read on 7 December 2026, revision 1389877657. messages.ts repeats it outside a letter. */
export const EM_DASH_HISTORY =
  'Wikipedia lists the sign under its historical indicators, since newer models are often made to avoid the dash, and calls it ' +
  'most useful with other indicators. The same section cites a July 2026 study in which, of contemporary models, only Claude ' +
  'used more em dashes than professional writers.';
const NUM = [...NUMBER_WORDS.en, ...NUMBER_WORDS.es].join('|');
// Verbs of movement before "to": "headed to" ends a trip, not a range (EST-07).
const MOVING_EN = String.raw`(?<![\p{L}])(?:head(?:ed|ing|s)?|go(?:es|ing)?|went|travel(?:l?ed|l?ing|s)?|driv(?:e|es|ing)|drove|fly(?:ing)?|flew|walk(?:ed|ing|s)?|mov(?:e|ed|es|ing)|get(?:ting)?|got|back)`;
const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december|' +
  'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';

const lexical: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'LEX-01',
    name: 'Tier 1 phrases (Spanish)',
    lang: 'es',
    level: 1,
    severity: 'high',
    patterns: {
      es: wordList([
        'me dirijo a (?:usted|ustedes)(?: para)?',
        'por medio de la presente',
        'expresar(?:les?)? mi (?:profundo |sincero |gran )?interés',
        'en el (?:dinámico|cambiante|competitivo) mundo',
        'en el panorama actual',
        'hoy más que nunca',
        'profundizar en',
        'sinergias?',
        'apasionad[oa]s? por',
        'me apasiona(?:n)?',
        'candidat[oa] ideal',
        'sería un honor',
        'estoy emocionad[oa] de',
        '(?:aportar|agregar) (?:un )?(?:gran |verdadero )?valor(?: significativo| agregado)?',
        'un testimonio de',
        'navegar (?:la|las|el|los) (?:complejidad(?:es)?|incertidumbre|desafíos|cambios)',
        'aprovechar mis (?:habilidades|conocimientos|capacidades)',
        'sólido historial',
        'no (?:dudes?|dude) en',
        // Accent dropped, as a chat is often typed, or decomposed (NFD), like REG-02's "encantaría".
        'quedo a (?:su|tu) (?:entera )?disposici(?:ó|o\u0301|o)n',
        'ponerme la camiseta',
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Template phrase that reads as generated.',
    suggestion: 'Cut it and state the fact it was standing in for: the role, a project, a number.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 12, Spanish Tier 1 list', section: '12, 13.2' },
    deviation:
      'Adds the section 12 entries missing from the 13.2 extract (en el panorama actual, apasionado por, me apasiona, ' +
      'aprovechar mis habilidades, navegar in a figurative sense) and the variant "aportar un valor significativo" from the ' +
      'section 15 neutral letter. "Disposición" also matches without its accent or decomposed, as a chat is often typed. ' +
      '"En resumen" and "en definitiva" are left to EST-05. ' +
      'Proactivo and orientado a resultados are left to ESP-04.',
    examples: [
      { lang: 'es', fire: 'Me dirijo a ustedes para presentar mi candidatura.', pass: 'Me dirijo a la oficina de Rosario los lunes.' },
      { lang: 'es', fire: 'Quedo a su entera disposición.', pass: 'El tablero queda a disposición de los gerentes.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-02',
    name: 'Tier 2 vocabulary (Spanish)',
    lang: 'es',
    level: 2,
    severity: 'medium',
    tier2Pool: true,
    patterns: {
      es: wordList([
        'crucial(?:es)?',
        String.raw`(?<!palabras? )claves?(?! fiscal)`,
        'fundamental(?:es)?',
        'esencial(?:es)?',
        'sólid[oa]s?',
        'integral(?:es)?',
        'robust[oa]s?',
        'potenci(?:ar|é|ó|ando)',
        'impuls(?:ar|é|ó|ando)',
        'foment(?:ar|é|ó|ando)',
        'destac(?:ar|é|ó|ando)',
        'subray(?:ar|é|ó|ando)',
        'innovador(?:a|es|as)?',
        'dinámic[oa]s?',
        'desafiantes?',
        'enriquecedor(?:a|es|as)?',
        'invaluables?',
        'meticulos[oa]s?',
        'versátil(?:es)?',
        'comprometid[oa]s?',
        'excelencia',
        'asimismo',
        'cabe destacar',
        'de cara a',
        'en pos de',
      ]),
    },
    flags: 'giu',
    message: 'Overused vocabulary. Tolerated twice per text, never the same word twice.',
    suggestion: 'Replace it with the fact or the plain word.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 12, Spanish Tier 2; Spanish analogues of Kobak et al. 2025', section: '4.1, 12' },
    deviation: 'Verbs also match the first-person and third-person preterite and the gerund, not only the infinitive.',
    falsePositives: '"clave" in "palabra clave" and "clave fiscal" is excluded; "dinámica" as a noun and "integral" in mathematics still match.',
    examples: [
      { lang: 'es', fire: 'Fue un proyecto fundamental para el área.', pass: 'Cargué la palabra clave del aviso.' },
      { lang: 'es', fire: 'Tengo una sólida formación.', pass: 'Solidifiqué la base de clientes.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-03',
    name: 'Tier 1 phrases (English)',
    lang: 'en',
    level: 1,
    severity: 'high',
    patterns: {
      en: wordList([
        'I am writing to (?:express|apply)',
        'keen interest',
        'delv(?:e|es|ed|ing)',
        'tapestry',
        'testament to',
        String.raw`in today['’]s (?:\p{L}+(?:-\p{L}+)* )?(?:world|landscape|market|environment)`,
        'proven track record',
        'fast-paced environment',
        'hit the ground running',
        'passionate about',
        'leverag(?:e|es|ed|ing) my',
        'synerg(?:y|ies)',
        'game[- ]changers?',
        'unlock(?:s|ed|ing)?',
        'embark(?:s|ed|ing)?',
        'navigat(?:e|ing) the complexities',
        'ideal (?:candidate|fit)',
        String.raw`I(?:['’]m| am) confident that (?:I(?:['’]d| would) be|my [\p{L} ]{1,40}makes? me) (?:a|an|the) (?:great|ideal|perfect|strong) fit`,
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Banned cover-letter phrase.',
    suggestion: 'Replace it with a fact from the CV: a project, a tool, a number, a year.',
    source: {
      evidence: ['MEDIDO', 'CONSENSO'],
      ref: 'Kobak et al. 2025, Science Advances (arxiv.org/pdf/2406.07016); section 12, English Tier 1',
      section: '4.1, 12, 13.2',
    },
    deviation:
      'Generalizes "I am confident that I would be a great fit" to its common variants and adds "ideal fit". ' +
      '"Thank you for your time and consideration" is Tier 1 only as the sole closing line, which needs the letter structure; not implemented.',
    falsePositives: '"unlock" and "embark" in their literal sense.',
    examples: [
      { lang: 'en', fire: 'I have a proven track record in retail analytics.', pass: 'We tracked a record number of orders in 2023.' },
      { lang: 'en', fire: 'Let me delve into the details.', pass: 'The delivery team shipped it in May.' },
      { lang: 'en', fire: "In today's fast-paced world, data matters.", pass: 'Today I shipped the report.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-04',
    name: 'Tier 2 vocabulary (English)',
    lang: 'en',
    level: 2,
    severity: 'medium',
    tier2Pool: true,
    patterns: {
      en: wordList([
        'crucial',
        'pivotal',
        'robust',
        'comprehensive',
        'seamless(?:ly)?',
        'enhanc(?:e|es|ed|ing)',
        'foster(?:s|ed|ing)?',
        'align(?:s|ed|ing)? with',
        'highlight(?:s|ed|ing)?',
        'showcas(?:e|es|ed|ing)',
        'underscor(?:e|es|ed|ing)',
        'meticulous(?:ly)?',
        'intricate',
        'commendable',
        'innovative',
        'dynamic',
        'invaluable',
        'additionally',
        'moreover',
        'furthermore',
        'ultimately',
        'key (?:role|player|skills?|insights?|drivers?|factors?|strengths?|areas?|aspects?|takeaways?)',
      ]),
    },
    flags: 'giu',
    message: 'Excess style vocabulary. Tolerated twice per text, never the same word twice.',
    suggestion: 'Use the plain verb or the fact.',
    source: {
      evidence: ['MEDIDO'],
      ref: 'Liang et al. 2024, ICML (arxiv.org/html/2403.07183v2); Kobak et al. 2025',
      section: '4.1, 12, 13.2',
    },
    weaker: {
      label: '"this matters", "why X matters"',
      patterns: { en: wordList([String.raw`this\s+matters`, String.raw`why\s+(?:[\p{L}\p{N}'’-]+\s+){1,3}matters(?=\s*(?:[.,;:!?)\]"”’]|$))`]) },
      severity: 'low',
      source: {
        evidence: ['REPORTADO'],
        ref: 'Graphite, 1 October 2026, via Metatalks: "this matters" and "why X matters" in Claude Opus 5.5 (commercial source)',
        section: '4.1',
      },
    },
    deviation:
      '"key" from the section 12 list only matches before a small set of abstract nouns, so "API key" does not count. ' +
      '"this matters" and "why X matters" come from a commercial source the report tags REPORTADO, so they share the ' +
      'Tier 2 budget but are reported at low severity; X is one to three words, a bound the report does not give, ' +
      'and "matters" must end the clause, so the noun ("why legal matters are slow") does not count.',
    examples: [
      { lang: 'en', fire: 'This was a pivotal year for the team.', pass: 'I built the pivot table in an hour.' },
      { lang: 'en', fire: 'Additionally, I wrote the docs.', pass: 'I added two columns to the report.' },
      { lang: 'en', fire: 'This matters for the March close.', pass: 'The matters on the agenda were closed.' },
      { lang: 'en', fire: 'That is why the Rosario branch matters.', pass: 'It matters little which branch goes first.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-05',
    name: 'Intensifiers',
    lang: 'both',
    level: 2,
    severity: 'low',
    budget: 1,
    patterns: {
      en: wordList(['really', 'truly', 'deeply', 'incredibly', 'extremely', 'highly', 'genuinely']),
      es: wordList([
        'realmente', 'verdaderamente', 'sumamente', 'altamente', 'increíblemente', 'extremadamente', 'profundamente', 'genuinamente',
      ]),
    },
    flags: 'giu',
    message: 'Intensifier. One can be voice; two are a tic.',
    suggestion: 'Delete it.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 3 audit of the earlier rule set', section: '3, 13.2' },
    examples: [
      { lang: 'en', fire: 'I am truly excited about the role.', pass: 'That figure is true for 2024.' },
      { lang: 'es', fire: 'Estoy realmente interesada.', pass: 'La realidad del área es otra.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-06',
    name: 'Self-proclaimed honesty or humility',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: {
      en: wordList(['to be (?:honest|frank)', 'honestly', 'let me be (?:clear|candid)', 'no fluff', 'humbly']),
      es: wordList([
        'para ser (?:sincer[oa]|honest[oa]|franc[oa])',
        'te lo digo como es',
        'sin rodeos',
        'nada se inventa',
        'con total transparencia',
        'humildemente',
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Announcing honesty adds nothing when the letter is true and makes it worse when it is not.',
    suggestion: 'Delete it.',
    source: { evidence: ['CONSENSO'], ref: 'Section 3 audit; section 12', section: '3, 12, 13.2' },
    examples: [
      { lang: 'en', fire: 'To be honest, I have not used Looker.', pass: 'I was honest about the gap.' },
      { lang: 'es', fire: 'Para ser sincera, no usé dbt.', pass: 'Fui sincera sobre lo que falta.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-07',
    name: 'Tier 3 context words (Spanish)',
    lang: 'es',
    level: 3,
    severity: 'medium',
    patterns: {
      es: wordList([
        'equipos?', 'impactos?', 'lider(?:ar|é|ó|ando|azgo)', 'desafíos?', 'resultados?', 'experiencias?', 'habilidades',
        'crecimiento', 'aprendizaje', 'motivación', 'feedback', 'rol(?:es)?', 'expertise',
      ]),
    },
    flags: 'giu',
    message: 'Context word without an anchor in its sentence. It counts against the Tier 2 budget.',
    suggestion: 'Put a number, a tool, a name or a year in the same sentence, or cut the word.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 12, Tier 3 decision rule', section: '12' },
    deviation: 'The report lists these words without an id; LEX-07 is this implementation\'s id.',
    examples: [
      { lang: 'es', fire: 'Me gusta el trabajo en equipo.', pass: 'Compré equipamiento para la oficina.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'LEX-08',
    name: 'Tier 3 context words (English)',
    lang: 'en',
    level: 3,
    severity: 'medium',
    patterns: {
      en: wordList([
        'teams?', 'impact(?:s|ful)?', 'lead(?:s|ing)?', 'led', 'challenges?', 'results?', 'driv(?:e|es|ing)', 'drove',
        'collaborat(?:e|es|ed|ing|ion)', 'stakeholders?', 'ownership',
      ]),
    },
    flags: 'giu',
    message: 'Context word without an anchor in its sentence. It counts against the Tier 2 budget.',
    suggestion: 'Put a number, a tool, a name or a year in the same sentence, or cut the word.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 12, Tier 3 decision rule', section: '12' },
    deviation: 'The report lists these words without an id; LEX-08 is this implementation\'s id.',
    examples: [{ lang: 'en', fire: 'I love working with the team.', pass: 'I teamed up with finance.' }],
  },
];

const specificity: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'ESP-01',
    name: 'Inflated quantity (candidate for the judge)',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      en: `${B}(?:over|more than|nearly|almost|close to)\\s+(?:\\d+|${NUMBER_WORDS.en.join('|')})${E}`,
      es: `${B}(?:más de|cerca de|casi)\\s+(?:\\d+|${NUMBER_WORDS.es.join('|')})${E}`,
    },
    flags: 'giu',
    message: 'Rounded-up quantity. In the rubric an inflated figure disqualifies the letter, but only the CV can confirm it.',
    suggestion: 'Use the exact figure from the CV: "four years", "since 2022".',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 1.4; rubric disqualifiers, section 10', section: '1.4, 10, 13.2' },
    deviation:
      'The report rates ESP-01 as disqualifying. A regex cannot see the CV, so here it is a level 2 candidate for the ' +
      'model judge. Spelled-out numbers match too ("más de cuatro años", from the section 15 letter).',
    falsePositives: '"over three days" as a duration.',
    examples: [
      { lang: 'es', fire: 'Tengo más de cuatro años de experiencia.', pass: 'Tengo cuatro años de experiencia.' },
      { lang: 'en', fire: 'I have more than 5 years in retail.', pass: 'I have 5 years in retail.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'ESP-04',
    name: 'Self-assessment without proof',
    lang: 'both',
    level: 1,
    severity: 'high',
    anchorExempt: true,
    quoteExempt: true,
    patterns: {
      en: wordList(['proactive', 'passionate', 'results-driven', 'detail-oriented', 'self-starter']),
      es: wordList(['proactiv[oa]s?', 'apasionad[oa]s?', 'orientad[oa]s? a resultados', 'resilientes?', 'detallistas?']),
    },
    flags: 'giu',
    message: 'Character adjective with no fact in the sentence to back it.',
    suggestion: 'Show the trait with a fact from the CV, or cut it.',
    source: { evidence: ['CONSENSO'], ref: 'Sections 1.4 and 13.1', section: '1.4, 13.2' },
    examples: [
      { lang: 'es', fire: 'Soy una persona proactiva.', pass: 'Valoro la proactividad del área.' },
      { lang: 'en', fire: 'I am a results-driven analyst.', pass: 'The results drove a second release.' },
    ],
  },
];

const structure: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'EST-01',
    name: 'Negative parallelism',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: {
      es:
        String.raw`(?<![\p{L}])no (?:(?:es|son|era|fue|se trata de)(?: (?:solo|sólo|solamente|simplemente))?|se trata (?:solo|sólo|solamente|simplemente) de)[^.;!?\n]{1,60}[,:;—–]\s*(?:es|son|sino|se trata de)(?![\p{L}])` +
        String.raw`|(?<![\p{L}])no (?:es|son|era|fue) (?:solo|sólo|solamente|simplemente) [^.!?\n]{1,60}[.!]\s+(?:es|son|era|fue)(?![\p{L}])`,
      en:
        String.raw`(?<![\p{L}])(?:(?:it['’]s|it is|this is|that['’]s|they['’]re|it was) not|isn['’]t|aren['’]t|wasn['’]t)` +
        String.raw`(?: (?:just|only|merely)[^.;!?\n]{1,60}[,:;—–]\s*(?:it['’]s|it is|they['’]re|this is|but)|[^.;!?\n]{1,60}[,:;—–]\s*(?:it['’]s|it is|they['’]re|this is))(?![\p{L}])` +
        String.raw`|(?<![\p{L}])(?:it['’]s|it is|this is|that['’]s) not (?:just|only|merely) [^.!?\n]{1,60}[.!]\s+(?:it['’]s|it is|this is|that['’]s)(?![\p{L}])`,
    },
    flags: 'giu',
    message: 'Negative parallelism ("not X, it is Y"), one of the most durable signs of generated text.',
    suggestion: 'State Y directly, with the fact that supports it.',
    source: { evidence: ['REPORTADO'], ref: WIKI, section: '4.2, 13.2' },
    deviation:
      'In English, a plain "it\'s not X, but Y" only fires with just/only/merely; without them it is an ordinary contrast. ' +
      'Adds the two-sentence form ("This is not just a tool. It\'s a platform."), which the report\'s one-sentence regex misses, ' +
      'only with just/only/merely (solo/simplemente). Line breaks end the match. In Spanish the adverb may come before or after "de" ("no se trata solo de", "no se trata de solo").',
    examples: [
      { lang: 'es', fire: 'Los datos no son solo números: son la clave.', pass: 'Los datos no son públicos.' },
      { lang: 'en', fire: "It's not just a job, it's a calling.", pass: "It's not cheap, but it pays for itself in a month." },
      { lang: 'en', fire: "This is not just a tool. It's a platform.", pass: "This is not a tool. It's a script I wrote in 2023." },
      { lang: 'es', fire: 'No es solo un tablero. Es una forma de pensar.', pass: 'No es un tablero. Es una planilla de 2023.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-02',
    name: '"Not only... but also"',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      es: String.raw`(?<![\p{L}])no s[oó]lo(?![\p{L}])[^.\n]{1,80}(?<![\p{L}])sino(?: también| que)?(?![\p{L}])`,
      en: String.raw`(?<![\p{L}])not only(?![\p{L}])[^.\n]{1,80}(?<![\p{L}])but also(?![\p{L}])`,
    },
    flags: 'giu',
    message: 'Additive template.',
    suggestion: 'Write two sentences, each with its fact.',
    source: { evidence: ['REPORTADO'], ref: WIKI, section: '4.2, 13.2' },
    examples: [
      { lang: 'en', fire: 'The script was not only faster but also cheaper.', pass: 'The script runs not only on weekdays.' },
      { lang: 'es', fire: 'No solo optimicé procesos sino que también capacité al equipo.', pass: 'No solo eso: también cambió el horario.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-03',
    name: 'Abstract triad',
    lang: 'both',
    level: 2,
    severity: 'medium',
    budget: 1,
    patterns: {
      es: String.raw`(?<![\p{L}])\p{L}+(?:ción|sión|dad|miento|ncia|ismo)\s*,\s*\p{L}+(?:ción|sión|dad|miento|ncia|ismo)\s*(?:,\s*)?(?:y|e)\s+\p{L}+(?:ción|sión|dad|miento|ncia|ismo)(?![\p{L}])`,
      en: String.raw`(?<![\p{L}])\p{L}+(?:tion|sion|ity|ness|ment|ence|ance|ism)\s*,\s*\p{L}+(?:tion|sion|ity|ness|ment|ence|ance|ism)\s*(?:,\s*)?and\s+\p{L}+(?:tion|sion|ity|ness|ment|ence|ance|ism)(?![\p{L}])`,
    },
    flags: 'giu',
    message: 'Three abstract nouns in a row. One per text is tolerated; lists of concrete tools do not count.',
    suggestion: 'Replace the triad with one fact.',
    source: { evidence: ['CONSENSO', 'SÍNTESIS'], ref: 'Wikipedia talk, Signs of AI writing, Archive 4', section: '3, 4.2, 13.2' },
    deviation: 'Suffixes split per language (the report uses one mixed list), and English adds -sion, -ance and -ism.',
    falsePositives: 'A triad of concrete nouns that happen to share the suffixes ("facturación, conciliación y liquidación" as real tasks). The judge confirms.',
    examples: [
      { lang: 'en', fire: 'We value innovation, collaboration, and excellence.', pass: 'I used SQL, Python, and Power BI.' },
      { lang: 'es', fire: 'Aporto dedicación, responsabilidad y excelencia.', pass: 'Uso SQL, Python y Power BI.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-04',
    name: 'Throat-clearing opener',
    lang: 'both',
    level: 1,
    severity: 'high',
    sentenceStart: true,
    patterns: {
      es: String.raw`^(?:En (?:el|un) (?:mundo|panorama|contexto|entorno|mercado) (?:actual|de hoy|cada vez más)|En el (?:dinámico|cambiante|competitivo) mundo|Hoy (?:en día|más que nunca)|Es importante (?:destacar|señalar|mencionar)|Cabe (?:destacar|señalar|mencionar))(?![\p{L}])`,
      en: String.raw`^(?:In today['’]s|In an ever|In the (?:ever-)?(?:evolving|changing|fast-paced) (?:world|landscape)|It is important to (?:note|mention|highlight)|It['’]s (?:worth noting|important to note))(?![\p{L}])`,
    },
    flags: 'giu',
    message: 'The sentence prepares to say something instead of saying it.',
    suggestion: 'Start with the role and the proof.',
    source: { evidence: ['CONSENSO'], ref: 'Sections 1.1 and 4.2', section: '4.2, 13.2' },
    deviation: 'The report checks only the first sentence; here every sentence start is checked, because the phrases are no better in the middle of a letter.',
    examples: [
      { lang: 'es', fire: 'Hoy en día los datos lo son todo.', pass: 'Hoy cerré el reporte de octubre.' },
      { lang: 'en', fire: 'It is important to note that I know SQL.', pass: 'It is a SQL Server shop.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-05',
    name: 'Summary closer',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: {
      es: wordList(['en resumen', 'en definitiva', 'en conclusión', 'en síntesis', 'para concluir']),
      en: wordList(['in summary', 'in conclusion', 'to sum up']),
    },
    closingPatterns: {
      en: String.raw`(?<![\p{L}])(?:overall|ultimately),`,
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Closing formula that repeats what was already said.',
    suggestion: 'Close with a concrete request: a call, a date, a demo.',
    source: { evidence: ['REPORTADO'], ref: 'erkansaka.net summary of Wikipedia, Signs of AI writing', section: '4.2, 13.2' },
    deviation:
      '"Overall," and "ultimately," open ordinary sentences in the middle of a letter, so they only count in the last two ' +
      'prose sentences. Elsewhere "ultimately" is still a Tier 2 word (LEX-04). The other phrases count anywhere.',
    falsePositives: '"Overall, the project shipped on time." as the last fact of a letter that then closes with a request in one sentence.',
    examples: [
      { lang: 'es', fire: 'En resumen, soy la candidata ideal.', pass: 'Escribí el resumen del cierre mensual.' },
      { lang: 'en', fire: 'I built the report. Overall, I am a strong fit.', pass: 'The overall cost fell 12% in 2023.' },
      {
        lang: 'en',
        fire: 'In conclusion, I fit the role.',
        pass: 'I wrote the 12 reports. Overall, the cost fell 12% in 2023. I documented it. I want the role.',
      },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-07',
    name: 'False range',
    lang: 'both',
    level: 2,
    severity: 'low',
    patterns: {
      es: String.raw`(?<![\p{L}])[Dd]esde\s+(?!\s{4}|\d|\p{Lu}|(?:${NUM}|${MONTHS})(?![\p{L}]))[^,.;\n]{2,40}\s+hasta\s+(?!\d|\p{Lu}|(?:${NUM}|${MONTHS})(?![\p{L}]))`,
      en: String.raw`(?<![\p{L}])[Ff]rom\s+(?!\s{4}|\d|\p{Lu}|(?:${NUM}|${MONTHS})(?![\p{L}]))[^,.;\n]{2,40}(?<!${MOVING_EN})\s+to\s+(?!\d|\p{Lu}|(?:${NUM}|${MONTHS})(?![\p{L}]))`,
    },
    // No "i": \p{Lu} has to see case, so "From" and "Desde" are spelled out. \s{4}: the text between the
    // two words may take the last three spaces of the run before it, as masked code needs, and never more.
    flags: 'gu',
    message: '"From X to Y" with abstract ends, which suggests a scale that does not exist.',
    suggestion: 'List what was actually done.',
    source: { evidence: ['REPORTADO'], ref: WIKI, section: '4.2, 13.2' },
    deviation:
      'Number words and month names are excluded at both ends, as the report allows dates and figures. So is an end ' +
      'that starts in uppercase, a named place or thing, and in English a "to" right after a verb of movement ' +
      '("headed to"): both are routes, which real chat holds (MultiWOZ, 4 December 2026).',
    falsePositives: '"from the office to the client" and other literal movement between unnamed places.',
    examples: [
      { lang: 'en', fire: 'I handle everything from analysis to strategy.', pass: 'It went from three days to four hours.' },
      { lang: 'es', fire: 'Cubro desde el análisis hasta la estrategia.', pass: 'Trabajé desde marzo hasta octubre.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-08',
    name: 'Participle tail',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      es:
        String.raw`(?<![\p{L}])\p{L}+(?:é|ó|aron|ieron)(?![\p{L}])[^.;\n]{0,80},\s+\p{L}+(?:ando|iendo|yendo)(?![\p{L}])` +
        String.raw`|[,—–]\s*(?:\p{L}+mente\s+)?(?:logrando|consiguiendo|permitiendo|generando|obteniendo|alcanzando|garantizando|asegurando|fomentando|impulsando|contribuyendo|mejorando|optimizando|reduciendo|aumentando|aportando|demostrando|siendo)(?![\p{L}])`,
      en:
        String.raw`(?<![\p{L}])\p{L}+ed(?![\p{L}])[^.;\n]{0,80},\s+\p{L}+ing(?![\p{L}])` +
        String.raw`|[,—–]\s*(?:\p{L}+ly\s+)?(?:ensuring|fostering|driving|enabling|delivering|resulting in|leading to|contributing to|highlighting|underscoring|showcasing|reflecting|demonstrating|cutting|reducing|improving|increasing|boosting|saving)(?![\p{L}])`,
    },
    flags: 'giu',
    message: 'Gerund or participle tail that tacks a consequence onto the sentence.',
    suggestion: 'Give the result its own clause: "; so the close went from 3 days to 4 hours".',
    source: { evidence: ['NORMA', 'SÍNTESIS'], ref: 'NGLE (RAE/ASALE) on the gerund of posteriority; section 5.1', section: '4.2, 13.2' },
    deviation:
      'The report\'s pattern uses \\b after é and ó, which never matches in JavaScript, and it needs a past tense verb before the comma. ' +
      'Both versions miss the section 15 examples ("…visualización, logrando optimizar", and "consistently delivering" after a dash). ' +
      'This version fixes the boundary and adds a list of consequence gerunds after a comma or dash.',
    falsePositives:
      'Gerunds of simultaneous manner ("Trabajé en Rosario, viviendo en Funes"), and "-ing" nouns after a past verb ("I worked on X, including Y"). ' +
      'That is why it is level 2 and the judge decides.',
    examples: [
      { lang: 'es', fire: 'Automaticé el cierre, logrando reducir tiempos.', pass: 'Automaticé el cierre: pasó de tres días a cuatro horas.' },
      { lang: 'en', fire: 'I rebuilt the pipeline, ensuring data quality.', pass: 'I rebuilt the pipeline in 2023.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'EST-09',
    name: 'Process narration',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      es: wordList(['tras (?:analizar|revisar|leer)', '(?:después|luego) de (?:analizar|revisar|leer)']),
      en: wordList(['after (?:reviewing|analyzing|reading)', 'having (?:reviewed|read)', 'upon (?:review|closer)']),
    },
    flags: 'giu',
    message: 'Narrates the writing process. The fact does not need an escort.',
    suggestion: 'Delete the clause and keep the fact.',
    source: { evidence: ['REPORTADO'], ref: 'Wikipedia talk, Signs of AI writing, Archive 8', section: '1.2, 4.2, 13.2' },
    examples: [
      { lang: 'en', fire: 'After reviewing the job description, I believe I fit.', pass: 'I review the job board every morning.' },
      { lang: 'es', fire: 'Tras analizar la oferta, considero que encajo.', pass: 'Analicé la oferta de stock por sucursal.' },
    ],
  },
];

const rhetoric: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'RET-01',
    name: 'Flattery without a fact',
    lang: 'both',
    level: 2,
    severity: 'medium',
    anchorExempt: true,
    patterns: {
      es: wordList([
        'una empresa (?:tan )?(?:innovadora|líder|prestigiosa|reconocida)',
        '(?:su|esta|una|tan) (?:prestigiosa|reconocida|innovadora|destacada) (?:empresa|organización|compañía)',
      ]),
      en: wordList([
        'such an? (?:innovative|prestigious|leading) (?:company|organization|team)',
        'your (?:prestigious|innovative|esteemed) (?:company|organization|firm)',
      ]),
    },
    flags: 'giu',
    message: 'Praise for the company with nothing the candidate knows about it.',
    suggestion: 'Name a product, a public figure or a dated news item, or cut the praise.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 4.3', section: '4.3, 13.2' },
    deviation: 'Adds "su prestigiosa organización" and its variants, from the section 15 neutral letter.',
    examples: [
      { lang: 'es', fire: 'Quiero sumarme a una empresa tan innovadora.', pass: 'La empresa abrió la sucursal de Salta.' },
      { lang: 'en', fire: 'I would love to join such an innovative company.', pass: 'The company is hiring two analysts.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'RET-03',
    name: 'Vague attribution',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      es: wordList(['los expertos (?:coinciden|afirman)', '(?:diversos|numerosos) estudios', 'se sabe que']),
      en: wordList(['experts agree', 'studies show', 'it is widely (?:known|recognized)']),
    },
    flags: 'giu',
    message: 'Attribution without a source.',
    suggestion: 'Name the source or cut the claim.',
    source: { evidence: ['REPORTADO'], ref: WIKI, section: '1.2, 4.3, 13.2' },
    examples: [
      { lang: 'en', fire: 'Studies show that dashboards help.', pass: 'The 2023 study showed a drop.' },
      { lang: 'es', fire: 'Numerosos estudios lo confirman.', pass: 'Un estudio de 2024 lo midió.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'RET-04',
    name: 'Excessive hedging',
    lang: 'both',
    level: 2,
    severity: 'low',
    budget: 1,
    patterns: {
      es: wordList(['podría quizás', 'tal vez podría']),
      en: wordList(['might potentially', 'could possibly', 'may perhaps']),
    },
    flags: 'giu',
    message: 'Stacked hedges.',
    suggestion: 'Say it or leave it out.',
    source: { evidence: ['CONSENSO'], ref: 'Section 4.3', section: '4.3, 13.2' },
    examples: [
      { lang: 'en', fire: 'I could possibly help with Looker.', pass: 'I could help with Looker.' },
      { lang: 'es', fire: 'Podría quizás sumar algo.', pass: 'Podría sumar el tablero.' },
    ],
  },
];

const format: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'FMT-01',
    name: 'Markdown in plain text',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: {
      en: String.raw`\*\*[^*\n]+\*\*|__[^_\n]+__|^#{1,6}[ \t]|^[ \t]*(?:[-*•]|\d+[.)])[ \t]+`,
      es: String.raw`\*\*[^*\n]+\*\*|__[^_\n]+__|^#{1,6}[ \t]|^[ \t]*(?:[-*•]|\d+[.)])[ \t]+`,
    },
    flags: 'gmu',
    message: 'Markdown in a plain-text field. A portal shows the asterisks and hashes as typed.',
    suggestion: 'Write it as plain prose.',
    source: { evidence: ['REPORTADO'], ref: 'Wikipedia, Signs of AI writing, October 2026', section: '4.4, 13.2' },
    deviation: '\\s became [ \\t] so a match cannot run across lines.',
    falsePositives: 'A PDF with its own layout, where lists are legitimate. Lint the portal version.',
    plainTextOnly: true,
    examples: [
      { lang: 'en', fire: 'I use **Python** daily.', pass: 'I use Python daily.' },
      { lang: 'es', fire: '- Power BI\n- SQL', pass: 'Power BI y SQL.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'FMT-02',
    name: 'Emoji',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: {
      en: String.raw`(?![©®™])\p{Extended_Pictographic}`,
      es: String.raw`(?![©®™])\p{Extended_Pictographic}`,
    },
    flags: 'gu',
    message: 'Emoji in a cover letter.',
    suggestion: 'Delete it.',
    source: { evidence: ['CONSENSO'], ref: 'Section 4.4', section: '4.4, 13.2' },
    deviation: '© ® and ™ belong to Extended_Pictographic but are not emoji; they are excluded.',
    examples: [{ lang: 'en', fire: 'Excited to apply 🚀', pass: 'Power BI® dashboard' }],
  },
  {
    kind: 'pattern',
    id: 'FMT-03',
    name: 'Title Case (Spanish)',
    lang: 'es',
    level: 2,
    severity: 'medium',
    patterns: { es: String.raw`^(?:\p{Lu}\p{Ll}+[ \t]+){2,}\p{Lu}\p{Ll}+[ \t]*$` },
    flags: 'gmu',
    message: 'Every word capitalized, copied from English. Spanish capitalizes only the first word and proper nouns.',
    suggestion: '"Analista de datos senior".',
    source: { evidence: ['NORMA'], ref: 'RAE, Ortografía 2010', section: '4.4, 13.2' },
    deviation: 'No i flag, since it would make \\p{Lu} match lowercase letters. \\s became [ \\t].',
    falsePositives: 'Three-word proper names ("Universidad Nacional Rosario", "María José Ferreyra"). Fixable with a list of names from the CV.',
    examples: [
      { lang: 'es', fire: 'Analista De Datos Senior', pass: 'Analista de datos senior' },
      { lang: 'es', fire: 'Ingeniera De Datos Junior', pass: 'ingeniera de datos junior' },
    ],
  },
  {
    kind: 'pattern',
    id: 'FMT-04',
    name: 'Unfilled placeholder or chat residue',
    lang: 'both',
    level: 1,
    severity: 'disqualify',
    patterns: {
      en: `${PLACEHOLDER}|<[A-Z_ ]{3,}>|(?<![\\p{L}])[Aa]s an AI(?: language model)?(?![\\p{L}])`,
      es: `${PLACEHOLDER}|<[A-ZÁÉÍÓÚÑ_ ]{3,}>|(?<![\\p{L}])[Cc]omo (?:un )?modelo de lenguaje|(?<![\\p{L}])[Cc]omo una IA(?![\\p{L}])`,
    },
    flags: 'gu',
    message: 'Template placeholder or chat residue. The rubric disqualifies the letter.',
    suggestion: 'Fill in the value or delete the line.',
    source: { evidence: ['SÍNTESIS'], ref: 'Sections 1.4 and 10', section: '1.4, 10, 13.2' },
    deviation:
      'The report\'s bracket branch, \\[[^\\]\\n]{2,40}\\], matches any bracketed text, so "[sic]", "[2023]" or a ' +
      'citation "[12]" would disqualify a letter. Here a bracket only counts when it looks like a placeholder: a capital ' +
      'first, letters, spaces and underscores only, at most five words. ' +
      'Compiled without i: with it, <[A-Z ]{3,}> also matches HTML tags such as <div>. ' +
      '"como IA" became "como una IA" so that "uso Claude como IA de apoyo" does not disqualify a letter.',
    falsePositives:
      'A capitalized aside in brackets ("[Translated from Portuguese]") and a Markdown link label ("[Design decisions](#x)"). ' +
      'Lint plain text, not Markdown.',
    examples: [
      { lang: 'en', fire: 'I am excited to join [Company Name].', pass: 'I am excited to join Northwind Analytics.' },
      { lang: 'en', fire: 'Dear [HIRING_MANAGER],', pass: 'My thesis [sic] was on SQL [2023], with Python [pandas, numpy].' },
      { lang: 'en', fire: 'Hello <FIRST NAME>,', pass: 'I replaced every <div> with a <section>.' },
      { lang: 'es', fire: 'Me postulo a [Nombre de la empresa].', pass: 'Mi tesis [en prensa] fue sobre SQL.' },
      { lang: 'es', fire: 'Como modelo de lenguaje, no puedo opinar.', pass: 'Entrené un modelo de pronóstico de stock.' },
    ],
  },
];

const spanishOrthography: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'ORT-02',
    name: 'English quotes in Spanish',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: { es: '[“”"]' },
    flags: 'gu',
    message: 'Spanish norm prefers «angle quotes» first.',
    suggestion: 'Use «» unless the portal mangles them.',
    source: { evidence: ['NORMA'], ref: 'RAE, Ortografía 2010', section: '13.2' },
    examples: [{ lang: 'es', fire: 'Lo llamamos "cierre".', pass: 'Lo llamamos «cierre».' }],
  },
  {
    kind: 'pattern',
    id: 'ORT-03',
    name: 'Dash glued between words (Spanish)',
    lang: 'es',
    level: 2,
    severity: 'medium',
    patterns: { es: String.raw`\p{L}—\p{L}` },
    flags: 'gu',
    message: 'A raya between two words has no normative use in Spanish; it is the English em dash copied over.',
    suggestion: 'Use a comma, a colon or parentheses.',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas, "raya" (rae.es/dpd/raya)', section: '3, 13.2' },
    examples: [{ lang: 'es', fire: 'Convierto datos—decisiones.', pass: 'Convierto datos en decisiones.' }],
  },
  {
    kind: 'pattern',
    id: 'ORT-06',
    name: 'Accents removed in 2010',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: { es: wordList(['guión', 'guiónes', 'truhán', 'rió', 'lió', 'fié']) },
    flags: 'giu',
    message: 'Monosyllables that lost the accent in the 2010 Ortografía.',
    suggestion: '"guion", "rio", "lio".',
    source: { evidence: ['NORMA'], ref: 'RAE, Ortografía 2010', section: '13.2' },
    falsePositives: '"Rió" also names a place in some texts. "Sólo" is optional under the norm and not checked.',
    examples: [{ lang: 'es', fire: 'Escribí el guión del video.', pass: 'Escribí el guion del video.' }],
  },
];

const spanishGrammar: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'SIN-01',
    name: 'Dequeísmo',
    lang: 'es',
    level: 1,
    severity: 'high',
    patterns: {
      es: wordList([
        '(?:pienso|creo|opino|considero|supongo|imagino|me parece|resulta|es posible|es necesario|es probable) de que',
      ]),
    },
    flags: 'giu',
    message: '"de que" where the verb takes "que".',
    suggestion: '"Pienso que".',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas', section: '13.2' },
    examples: [{ lang: 'es', fire: 'Pienso de que puedo aportar.', pass: 'Me alegro de que hayas venido.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-02',
    name: 'Queísmo',
    lang: 'es',
    level: 2,
    severity: 'medium',
    patterns: {
      es: wordList([
        '(?:me (?:acuerdo|di cuenta|enteré|olvidé)|estoy (?:segur[oa]|convencid[oa])|tengo la (?:seguridad|certeza)|a pesar|en caso|a fin|con el fin) que',
      ]),
    },
    flags: 'giu',
    message: 'Missing "de" before "que".',
    suggestion: '"Me di cuenta de que".',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas', section: '13.2' },
    examples: [{ lang: 'es', fire: 'Me di cuenta que faltaba un índice.', pass: 'Me di cuenta de que faltaba un índice.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-05',
    name: 'Periphrastic passive',
    lang: 'es',
    level: 2,
    severity: 'low',
    budget: 1,
    patterns: { es: String.raw`(?<![\p{L}])(?:fue|fueron|ha sido|han sido|será|serán)\s+\p{L}+(?:ad|id)[oa]s?\s+por(?![\p{L}])` },
    flags: 'giu',
    message: 'Passive with "por": the agent hides behind the verb.',
    suggestion: 'Make the person the subject: "desarrollé".',
    source: { evidence: ['CONSENSO'], ref: 'Section 1.1, item 11', section: '13.2' },
    examples: [{ lang: 'es', fire: 'El tablero fue desarrollado por mí.', pass: 'Desarrollé el tablero.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-06',
    name: '"En base a"',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: { es: wordList(['en base a']) },
    flags: 'giu',
    message: 'Discouraged phrase.',
    suggestion: '"A partir de", "con base en", "según".',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas, "base"', section: '13.2' },
    examples: [{ lang: 'es', fire: 'Decido en base a datos.', pass: 'Decido a partir de datos.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-07',
    name: '"A nivel de" without a level',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: { es: String.raw`(?<![\p{L}])a nivel (?:de )?(?!del mar|freático)\p{L}+` },
    flags: 'giu',
    message: '"A nivel de" where nothing is being leveled.',
    suggestion: '"En el equipo", "para el área".',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas, "nivel"', section: '13.2' },
    falsePositives: 'A real hierarchy ("a nivel gerencial" in an org chart).',
    examples: [{ lang: 'es', fire: 'Mejoró mucho a nivel de equipo.', pass: 'La planta está a nivel del mar.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-08',
    name: '"El mismo" as a pronoun',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: {
      es: String.raw`(?<![\p{L}])(?:del|al|el|la|los|las|de la|de los) mism[oa]s?(?=\s*[.,;:)]|\s+(?:es|son|fue|ha|se|permite)(?![\p{L}]))`,
    },
    flags: 'giu',
    message: '"El mismo" used as a pronoun.',
    suggestion: 'Use the possessive or repeat the noun: "su uso".',
    source: { evidence: ['NORMA'], ref: 'RAE, Diccionario panhispánico de dudas, "mismo"', section: '13.2' },
    falsePositives: 'Identity statements ("El resultado fue el mismo.").',
    examples: [{ lang: 'es', fire: 'Armé el sistema y documenté el uso del mismo.', pass: 'Trabajé con el mismo equipo dos años.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-11',
    name: 'Chained possessives',
    lang: 'es',
    level: 2,
    severity: 'low',
    patterns: {
      es: String.raw`(?<![\p{L}])mis?\s+\p{L}+(?:\s+\p{L}+){0,2}\s*,\s*mis?\s+\p{L}+(?:\s+\p{L}+){0,2}\s*(?:,\s*)?(?:y|e)\s+mis?\s+\p{L}+`,
    },
    flags: 'giu',
    deviation: 'Each item may run to three words ("mi capacidad analítica, mi atención al detalle y mi orientación"), from the section 15 neutral letter.',
    message: 'Three possessives in a row, copied from English. Spanish drops the possessive when the owner is obvious.',
    suggestion: 'Replace the list with one fact.',
    source: { evidence: ['CONSENSO', 'NORMA'], ref: 'Section 1.1, item 10', section: '13.2' },
    examples: [{ lang: 'es', fire: 'Mi experiencia, mi compromiso y mi pasión.', pass: 'Mi experiencia y mi formación.' }],
  },
  {
    kind: 'pattern',
    id: 'REG-02',
    name: 'Workplace calques (Spanish)',
    lang: 'es',
    level: 2,
    severity: 'medium',
    patterns: {
      es: wordList([
        'aplic(?:ar|o|é|ando) (?:a|para) (?:un |el |la |este |esta )?(?:puesto|posición|búsqueda|vacante|rol)',
        'la posición de',
        'hac(?:er|e) sentido',
        'agregar valor',
        String.raw`me\s+encantar[ií]\p{M}*a\s+tener\s+la\s+oportunidad\s+de`,
      ]),
    },
    flags: 'giu',
    message: 'Calque from English job-search vocabulary.',
    suggestion: '"Postularme", "el puesto", "tener sentido".',
    source: { evidence: ['CONSENSO'], ref: 'Section 11, item 4', section: '13.2' },
    deviation:
      '"Me encantaría tener la oportunidad de" is matched as section 11, item 4 writes it, with no other inflection: the report gives none. ' +
      'The accent on "encantaría" may be dropped or decomposed (NFD), a spelling variant, not an inflection.',
    examples: [
      { lang: 'es', fire: 'Quiero aplicar a la posición.', pass: 'Me postulo al puesto.' },
      { lang: 'es', fire: 'Me encantaría tener la oportunidad de conversar.', pass: 'Me encantaría conversar el jueves.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'CAR-03',
    name: 'Apologizing for a gap',
    lang: 'both',
    level: 2,
    severity: 'medium',
    patterns: {
      es: wordList(['lamentablemente', 'desafortunadamente', '(?:aunque|si bien) no (?:tengo|cuento)']),
      en: wordList(['unfortunately', "although I (?:don['’]t|do not) have", 'I lack']),
    },
    flags: 'giu',
    message: 'The gap is stated as an apology.',
    suggestion: 'State it plainly, with the plan: "No trabajé con dbt; ...".',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 1.4, item 3', section: '13.2' },
    examples: [
      { lang: 'es', fire: 'Lamentablemente no tengo experiencia en dbt.', pass: 'No trabajé con dbt.' },
      { lang: 'en', fire: 'Unfortunately, I have not used Looker.', pass: "I haven't used Looker." },
    ],
  },
];

const englishGrammar: PatternRule[] = [
  {
    kind: 'pattern',
    id: 'SIN-EN-01',
    name: 'False friends',
    lang: 'en',
    level: 2,
    severity: 'medium',
    patterns: { en: wordList(['actually', 'eventually', 'assist(?:ed)? (?:to|at)', 'the career of', 'formation in', 'pretend(?:ed)? to']) },
    flags: 'giu',
    message: 'Possible false friend for a Spanish speaker ("actually" is not "actualmente").',
    suggestion: '"Currently", "attend", "a degree in", "training", "intend to".',
    source: { evidence: ['CONSENSO'], ref: 'Section 6.2', section: '6.2, 13.2' },
    falsePositives: '"actually" and "eventually" used in their English sense. A warning, not an error.',
    examples: [{ lang: 'en', fire: 'Actually I work at a retailer.', pass: 'Currently I work at a retailer.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-EN-03',
    name: 'Prepositions',
    lang: 'en',
    level: 2,
    severity: 'medium',
    patterns: {
      en: wordList([
        'depend(?:s|ing)? of',
        'interested on',
        'apply(?:ing)? to (?:the|this|a) (?:position|role|job)',
        'married with',
        'expert on doing',
        'graduated of',
      ]),
    },
    flags: 'giu',
    message: 'Preposition carried over from Spanish.',
    suggestion: '"depend on", "interested in", "apply for".',
    source: { evidence: ['CONSENSO'], ref: 'Section 6.2', section: '6.2, 13.2' },
    examples: [{ lang: 'en', fire: 'I am interested on the role.', pass: 'I am interested in the role.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-EN-04',
    name: 'Pluralized uncountables',
    lang: 'en',
    level: 2,
    severity: 'medium',
    patterns: { en: wordList(['informations', 'advices', 'knowledges', 'feedbacks', 'equipments', 'softwares', 'researches']) },
    flags: 'giu',
    message: 'Uncountable noun in the plural.',
    suggestion: '"information", "advice", "feedback".',
    source: { evidence: ['CONSENSO'], ref: 'Section 6.2', section: '6.2, 13.2' },
    examples: [{ lang: 'en', fire: 'I gathered informations from 30 branches.', pass: 'I gathered information from 30 branches.' }],
  },
  {
    kind: 'pattern',
    id: 'SIN-EN-06',
    name: 'Lowercase languages, days and months',
    lang: 'en',
    level: 2,
    severity: 'low',
    patterns: {
      en: wordList([
        'english', 'spanish', 'portuguese', 'french', 'german', 'italian',
        'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
        'january', 'february', 'april', 'june', 'july', 'september', 'october', 'november', 'december',
      ]),
    },
    flags: 'gu',
    message: 'English capitalizes languages, days and months.',
    suggestion: '"Spanish", "Monday", "October".',
    source: { evidence: ['CONSENSO'], ref: 'Section 6.2, SIN-EN-06', section: '6.2' },
    deviation: 'The report gives no regex for SIN-EN-06. "may", "march" and "august" are left out because they are common lowercase words.',
    examples: [{ lang: 'en', fire: 'I speak spanish and english.', pass: 'I speak Spanish and English.' }],
  },
];

const structural: StructuralRule[] = [
  {
    kind: 'structural',
    id: 'ESP-02',
    threshold: 'at least 1 anchor per 35 words',
    name: 'Anchor density',
    lang: 'both',
    level: 2,
    severity: 'high',
    message: 'Fewer than one anchor (number, tool, proper noun, year) per 35 words of prose.',
    suggestion: 'Add the facts from the CV that prove each claim.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 10, specificity dimension; Galdin and Silbert 2025', section: '10, 13.1' },
    deviation: 'Counted on prose sentences only, so salutation and signature lines are left out, as the report asks.',
    examples: [
      {
        lang: 'en',
        fire:
          'I am a motivated professional who enjoys solving problems with data and working with others. I believe that good ' +
          'analysis helps organizations make better choices, and I would like to bring that mindset to your company and grow with it.',
        pass: 'Since 2022 I have built Power BI dashboards on SQL Server for 30 branches, and in 2023 I automated the close in Python.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'EST-06',
    threshold: '0 in the first half',
    name: 'Rhetorical question as a hook',
    lang: 'both',
    level: 2,
    severity: 'medium',
    message: 'A question in the first half of the text reads as a hook.',
    suggestion: 'Answer it as a statement.',
    source: { evidence: ['CONSENSO'], ref: 'Section 4.2', section: '4.2, 13.2' },
    deviation:
      'The report counts every "?" and exempts a real question in the closing. Here a question is flagged only in the first half of the prose sentences.',
    examples: [
      {
        lang: 'en',
        fire: 'What makes a great analyst? I think it is curiosity. I built two dashboards. I wrote the SQL. I like the work.',
        pass: 'I built two dashboards. I wrote the SQL. I automated the close. I documented it. Could we talk on Thursday?',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'EST-10',
    threshold: '35 words (en), 40 (es)',
    name: 'Long sentence',
    lang: 'both',
    level: 2,
    severity: 'medium',
    message: 'Sentence over 35 words (English) or 40 words (Spanish).',
    suggestion: 'Split it, and let a short sentence carry the main fact.',
    source: { evidence: ['MEDIDO'], ref: 'Anthropic, prompting guide for Claude Fable 5.1 (density)', section: '8.2, 13.1' },
    examples: [
      {
        lang: 'en',
        fire:
          'I built the dashboard that the managers of all thirty branches review every week and wrote the queries that feed it, ' +
          'including the one that matches stock against invoicing by branch, which took several weeks of work with the finance team to get right.',
        pass: 'I built the dashboard that thirty branch managers review every week.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'EST-11',
    threshold: 'CV at least 0.25 with 8+ sentences',
    name: 'Flat rhythm',
    lang: 'both',
    level: 2,
    severity: 'low',
    message: 'Sentence lengths barely vary (coefficient of variation under 0.25 across 8 or more sentences).',
    suggestion: 'Follow a long sentence with a short one that fixes the fact.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 8.2; no validated threshold for letters exists', section: '8.2, 13.1' },
    examples: [
      {
        lang: 'en',
        fire:
          'I work with data every day. I build reports for the sales team. I write queries in SQL Server. I keep the dashboards current. ' +
          'I check the numbers each week. I talk with the branch managers. I document the main processes. I want to keep doing this work.',
        pass:
          'I work with data. I build the weekly sales report for thirty branch managers, on SQL Server queries I wrote and maintain. ' +
          'It runs on Mondays. When a number looks wrong, I trace it back through the stock and invoicing tables until I find the cause. ' +
          'Usually it is a late upload. I document each fix. The managers read it. I want more of this.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'FMT-05',
    threshold: '2 per text',
    name: 'Revelation colons',
    lang: 'both',
    level: 2,
    severity: 'low',
    message: 'More than two colons that set up a reveal.',
    suggestion: 'Write the sentence straight.',
    source: { evidence: ['REPORTADO'], ref: WIKI, section: '4.4, 13.1' },
    deviation: 'Counts a colon inside a line followed by a lowercase word; colons that end a line (salutations, list intros) do not count.',
    examples: [
      {
        lang: 'en',
        fire: 'The goal: clarity. The method: data. The result: growth.',
        pass: 'The method was simple: I compared stock with invoicing.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'ORT-01',
    threshold: '0',
    name: 'Missing opening ¿ or ¡',
    lang: 'es',
    level: 2,
    severity: 'medium',
    message: 'Spanish opens questions and exclamations with ¿ and ¡.',
    suggestion: '"¿Querés verlo?"',
    source: { evidence: ['NORMA'], ref: 'RAE, Ortografía 2010', section: '13.2' },
    deviation: 'Counts per sentence instead of over the whole text, so one sentence cannot hide another one\'s missing sign.',
    examples: [{ lang: 'es', fire: 'Querés verlo?', pass: '¿Querés verlo?' }],
  },
  {
    kind: 'structural',
    id: 'ORT-04',
    threshold: '1 aside per text, all closed',
    name: 'Unclosed or extra inciso dash (Spanish)',
    lang: 'es',
    level: 2,
    severity: 'medium',
    message: 'A raya that opens an aside must close it, and a letter tolerates one aside between rayas.',
    suggestion: 'Close the aside, or use commas or parentheses.',
    source: { evidence: ['NORMA'], ref: 'RAE, Ortografía básica, la raya como signo delimitador', section: '3, 13.2' },
    deviation: 'Rayas glued between two letters are left to ORT-03 and not counted here.',
    examples: [
      {
        lang: 'es',
        fire: 'Trabajé con Ana —una gran analista, que me enseñó SQL.',
        pass: 'Trabajé con Ana —una gran analista— y aprendí SQL.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'ORT-05',
    threshold: '1 per text',
    name: 'Em dash density (English)',
    lang: 'en',
    level: 2,
    severity: 'medium',
    message: 'More than one em dash in the text.',
    suggestion: 'Use a comma or a period.',
    source: {
      evidence: ['REPORTADO'],
      ref: `${WIKI}, "Overuse of em dashes (2022–September 2026)", under "Historical indicators", read on 7 December 2026`,
      section: '3, 13.2',
    },
    deviation: `The report sets one per cover letter. The budget does not scale with length, so lint longer texts section by section. ${EM_DASH_HISTORY}`,
    examples: [
      {
        lang: 'en',
        fire: 'I wrote the queries — all of them — myself.',
        pass: 'I wrote the queries — all forty of them.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'REG-01',
    threshold: '0',
    name: 'Mixed voseo and tuteo',
    lang: 'es',
    level: 1,
    severity: 'high',
    message: 'The text mixes voseo and tuteo. One register, start to end.',
    suggestion: 'Pick one: "querés... podés" or "quieres... puedes".',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 7.3', section: '7.3, 13.2' },
    deviation: '"mira" is dropped from the tuteo list because it is also the third person ("ella mira el tablero").',
    examples: [
      { lang: 'es', fire: 'Si querés, te muestro el tablero. Si puedes, avísame.', pass: 'Si querés, te muestro el tablero. Si podés, avisame.' },
    ],
  },
  {
    kind: 'structural',
    id: 'OFI-01',
    threshold: '1 per 12 words',
    name: 'Nominalization density',
    lang: 'both',
    level: 2,
    severity: 'low',
    message: 'More than one nominalization per 12 words.',
    suggestion: 'Turn the nouns back into verbs: "la optimización de" becomes "optimicé".',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 5, OFI-01 (actions as verbs); section 8.2, suffix approximation', section: '5, 8.2' },
    deviation:
      'The report\'s OFI-01 asks for actions as verbs and names nominalization regexes plus the judge as its check. ' +
      'This is the regex half, with the section 8.2 threshold (more than 1 per 12 words). It counts the words of prose, as ESP-02 ' +
      'does, so a subject line, a greeting or a signature does not count, and applies from 24 of them up.',
    examples: [
      {
        lang: 'es',
        fire:
          'La implementación de la optimización permitió la reducción de costos y la mejora de la coordinación entre áreas, con una ' +
          'consolidación de la información para la planificación.',
        pass: 'Optimicé el cierre mensual con Python y ahora tarda cuatro horas en lugar de tres días, así que los gerentes lo leen el lunes.',
      },
    ],
  },
  {
    kind: 'structural',
    id: 'MED-01',
    threshold: '2 per text',
    name: 'Adverbs in -mente',
    lang: 'es',
    level: 2,
    severity: 'low',
    message: 'More than two adverbs in -mente.',
    suggestion: 'Cut them or replace them with the fact.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 8.2', section: '8.2' },
    deviation:
      'The report gives this threshold in section 8.2 (Medición) without an id; MED-01 is this implementation\'s id. ' +
      'Spanish only: the report lists -ly as the English suffix but gives no threshold, and -ly also ends only, early, family, July and daily.',
    examples: [
      {
        lang: 'es',
        fire: 'Trabajé rápidamente, eficientemente y constantemente.',
        pass: 'Trabajé rápido y documenté cada paso.',
      },
    ],
  },
];

export const PATTERN_RULES: readonly PatternRule[] = [
  ...lexical,
  ...specificity,
  ...structure,
  ...rhetoric,
  ...format,
  ...spanishOrthography,
  ...spanishGrammar,
  ...englishGrammar,
];

export const STRUCTURAL_RULES: readonly StructuralRule[] = structural;

export const RULES: readonly Rule[] = [...PATTERN_RULES, ...STRUCTURAL_RULES];

/** One word of a phrase between the parts of MAIL-05, letters, digits, an apostrophe or a hyphen. */
const WORD = String.raw`[\p{L}\p{N}'’-]+`;
const PRESENCE_EN = String.raw`(?:digital|online|social\s+media)\s+presence`;
const PRESENCE_ES = String.raw`presencia\s+(?:digital|online|en\s+(?:l(?:í|i\u0301|i)nea|internet|redes(?:\s+sociales)?))`;
/**
 * The endings of the Spanish verbs of MAIL-05: infinitive, gerund, present, the voseo imperative, preterite, and
 * the future and conditional built on the infinitive ("potenciaremos", "fortalecería"). Each accent may be typed
 * composed or decomposed (NFD).
 */
const VERB_END_ES = String.raw`(?:(?:ar|er)(?:(?:é|e\u0301)|(?:á|a\u0301)[sn]?|emos|(?:í|i\u0301)a(?:s|mos|n)?)|ar|er|ando|iendo|amos|emos|an|en|a|e|o|(?:á|a\u0301)|(?:é|e\u0301)|(?:ó|o\u0301))`;
const STRONG_ES = String.raw`(?:s(?:ó|o\u0301|o)lida|fuerte|activa|robusta)`;

/**
 * Rules that only some genres run. They are not in RULES, so a cover letter, the default, and a
 * caller that passes RULES get the catalog as it was; a genre's profile in genres.ts adds them.
 * Each keeps the conventions of the catalog (source, section, examples, a README row).
 */
const mail: Rule[] = [
  {
    kind: 'structural',
    id: 'MAIL-01',
    threshold: '0 as the last sentence',
    name: 'Thanks formula as the only closing',
    lang: 'en',
    level: 1,
    severity: 'high',
    message: 'The mail closes on a stock thanks and nothing else.',
    suggestion: 'Close with the next step: what you will send, or when you can talk.',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 12, English Tier 1 ("thank you for your time and consideration" as the only closing line)', section: '12' },
    deviation:
      'The report bans the formula only as the sole closing line and gives no test for that. Here it fires when the formula, as a whole ' +
      'sentence or as the sign-off line itself, is followed only by a sign-off and a signature (whatever their punctuation), or by lines ' +
      'that are not prose, such as a name. A sentence of prose or a P.S. after it is one more closing line, so it does not fire. The report lists it ' +
      'for cover letters; it runs in email and follow-up, where the rest of the closing line usually is.',
    falsePositives: 'A mail whose request comes before the thanks, in the sentence above it.',
    examples: [
      {
        lang: 'en',
        fire: 'Hi Dana,\n\nI rebuilt the sales dashboard in Power BI in 2024.\n\nThank you for your time and consideration.\n\nBest,\nSam',
        pass: 'Hi Dana,\n\nThank you for your time and consideration. I can send the code sample on Monday.\n\nBest,\nSam',
      },
    ],
  },
  {
    kind: 'pattern',
    id: 'MAIL-02',
    name: '"Estimado/a" with a slash',
    lang: 'es',
    level: 2,
    severity: 'medium',
    patterns: { es: String.raw`${B}estimad[oa]s?[ \t]*\/[ \t]*[oa]s?${E}` },
    flags: 'giu',
    message: 'A greeting with both genders says the mail was written for nobody in particular.',
    suggestion: 'Greet the person by name, or the team: "Hola, Laura" or "Hola, equipo de datos".',
    source: { evidence: ['SÍNTESIS'], ref: 'Section 11, item 3 (slop of generated Spanish)', section: '11' },
    deviation: 'The report gives no tier, so it is level 2 at medium severity, like the other calques of section 11 (REG-02). It also matches the plural and spaces around the slash.',
    examples: [{ lang: 'es', fire: 'Estimado/a equipo:', pass: 'Estimada Laura:' }],
  },
  {
    kind: 'pattern',
    id: 'MAIL-03',
    name: 'Generic subject line',
    lang: 'both',
    level: 2,
    severity: 'medium',
    // ^ is the start of the text: only a subject on the first line counts.
    after: String.raw`^\s*(?:asunto|subject)[ \t]*:`,
    patterns: {
      es: String.raw`${B}oportunidad(?:es)?[ \t]+emocionantes?${E}`,
      en: String.raw`${B}exciting[ \t]+(?:new[ \t]+)?opportunit(?:y|ies)${E}`,
    },
    flags: 'giu',
    message: 'Generic subject. It says nothing the reader can sort the mail by.',
    suggestion: 'Role, name and one fact: "Analista de datos · Ana Ruiz · Power BI y Python".',
    source: {
      evidence: ['SÍNTESIS', 'REPORTADO'],
      ref:
        'Section 11, item 8 (subject: role, name and a fact; not "Oportunidad emocionante"); for English, Tracker, "Email Subject Line Tips to ' +
        'Boost Recruiting Outreach" (tracker-rms.com/blog/email-subject-line), read on 4 December 2026: messages should name skills ' +
        '"rather than vague terms like \u201cexciting opportunity\u201d"',
      section: '11',
    },
    deviation:
      'The subject is read from a first line that starts with "Asunto:" or "Subject:" (design decision D6). The report names one generic ' +
      'subject and no list, so only that phrase and its plural are matched; a subject that lacks the role, the name or the fact is not reported. ' +
      'The English pattern is the same phrase in English, "exciting opportunity", its plural and "exciting new opportunity"; the report ' +
      'gives only the Spanish example, and a recruiting vendor blog (REPORTADO) names the English one. "Interesting opportunity", which ' +
      'Workable lists as an over-used subject, is left out: no source treats it as a sign of a generated mail.',
    examples: [
      { lang: 'es', fire: 'Asunto: Oportunidad emocionante\n\nHola, Laura:', pass: 'Asunto: Analista de datos · Ana Ruiz · Power BI\n\nHola, Laura:' },
      { lang: 'en', fire: 'Subject: Exciting opportunity\n\nHi Dana,', pass: 'Subject: Data analyst · Sam Ortiz · Power BI\n\nHi Dana,' },
    ],
  },
  {
    kind: 'pattern',
    id: 'MAIL-04',
    name: 'Stock mail formulas',
    lang: 'both',
    level: 2,
    severity: 'low',
    patterns: {
      en: wordList([
        String.raw`(?:I )?(?:hope|trust) (?:this|my)(?: (?:message|e-?mail|note|letter))? finds you(?: all)? (?:well|in good (?:health|spirits))`,
        // Not after a subject: "We do not hesitate to call the carrier" reports a habit, not a closer.
        String.raw`(?<!\b(?:I|we|they|he|she|you|who) )(?:please )?(?:do not|don['’]t) hesitate to (?:contact|reach out|get in touch|call|write|ask|let me know)`,
        'at your earliest convenience',
        String.raw`(?:I look|I(?:['’]m| am) looking|looking) forward to (?:hearing (?:back )?from you|your (?:reply|response))`,
      ]),
      es: wordList([
        'espero que (?:este|el presente|mi) (?:mensaje|correo|mail|e-?mail) (?:te|le|lo|la|los|las) encuentre (?:muy )?bien',
        // The same opener with the reader as subject; "Espero que estés bien" stays out (an ordinary greeting).
        'espero que (?:te encuentres|se encuentren?) (?:muy )?bien',
        'quedo atent[oa] a (?:tus?|sus?|cualquier) (?:comentarios?|novedad(?:es)?|noticias?|respuestas?|consultas?|dudas?|inquietud(?:es)?)',
        'quedo a la espera de (?:tus?|sus?) (?:comentarios?|novedad(?:es)?|noticias?|respuestas?)',
        // With "su" or "tu" the closer is LEX-01's, at level 1. "del"/"de" after it is a thing put at
        // someone's disposal, as in "El servidor quedo a disposición del equipo" ("quedó" typed without its accent).
        String.raw`quedo a (?:entera |total )?disposici(?:ó|o\u0301|o)n(?!\s+del?(?![\p{L}]))`,
        'agradezco de antemano',
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Stock mail formula. It fills a line and tells this reader nothing.',
    suggestion: 'Cut it, or say the concrete thing: what you will send, or when you can talk.',
    source: {
      evidence: ['REPORTADO', 'SÍNTESIS'],
      ref:
        'Wikipedia, Signs of AI writing, "Phrasal templates and placeholder text" ("I hope this message finds you well"), read on 17 November 2026; ' +
        'the other formulas: the prose-rewriter live eval of 17 November 2026, where the register-fit judge named them as the line that decided a failure',
      section: '11',
    },
    deviation:
      'research/genres.md planned MAIL-04 for the English opener only, at low severity, because its one checked source is REPORTADO. ' +
      'The closers and the Spanish calque of the opener have no published source; they enter because a live eval of the rewriter ' +
      '(147 fictional cases, 17 November 2026) found them surviving rewrites that nothing reported, so they share the low severity. ' +
      'Level 2: a person writes each of them too, and one alone does not make a mail generated. It runs in whatsapp as well, where a ' +
      'mail formula is further out of place. "Thank you for your time and consideration" stays with MAIL-01, which reports it as the ' +
      'only closing; "quedo a su/tu (entera) disposición" and "no dudes en" stay with LEX-01, at level 1. "I hope you are doing well" ' +
      'and "Espero que estés bien" are left out: they read as ordinary greetings. Two pages read on 4 December 2026 agree: Grammarly ' +
      'offers "I hope you\'re doing well" as the alternative to "I hope this email finds you well", and Emphasis calls "I hope you\'re ' +
      'well" a cliché but also "a ritual" (research/genres.md, third pass).',
    falsePositives: 'A first mail to a stranger in a formal register, where a person may write any of them on purpose.',
    examples: [
      { lang: 'en', fire: 'I hope this email finds you well.', pass: 'I hope the move went well.' },
      { lang: 'en', fire: 'Please do not hesitate to contact me.', pass: 'I did not hesitate to call the carrier.' },
      { lang: 'en', fire: 'Send it at your earliest convenience.', pass: 'Send it by Friday.' },
      { lang: 'en', fire: 'I look forward to hearing from you.', pass: 'I look forward to Thursday.' },
      { lang: 'es', fire: 'Espero que este mensaje te encuentre muy bien.', pass: 'Espero que el tablero te sirva.' },
      { lang: 'es', fire: 'Quedo atenta a tus comentarios.', pass: 'Quedo atenta al tablero de marzo.' },
      { lang: 'es', fire: 'Quedo a disposición por cualquier duda.', pass: 'El archivo queda a disposición de los gerentes.' },
      { lang: 'es', fire: 'Agradezco de antemano tu respuesta.', pass: 'Te agradezco el dato.' },
      { lang: 'en', fire: 'I trust this email finds you well.', pass: 'We do not hesitate to call the carrier when a parcel is late.' },
      { lang: 'es', fire: 'Quedo a la espera de su respuesta.', pass: 'El servidor quedo a disposición del equipo.' },
      { lang: 'es', fire: 'Espero que se encuentre muy bien.', pass: 'Espero que estés bien.' },
      { lang: 'en', fire: 'I hope this message finds you well.', pass: "I hope you're doing well." },
    ],
  },
  {
    kind: 'pattern',
    id: 'MAIL-05',
    name: 'Marketing stock phrases',
    lang: 'both',
    level: 2,
    severity: 'low',
    patterns: {
      en: wordList([
        String.raw`(?:take|takes|taking|took|taken)\s+(?:${WORD}\s+){0,4}?(?:to|into)\s+the\s+next\s+level(?!\s+of${E})`,
        String.raw`(?:boost(?:s|ed|ing)?|enhanc(?:e|es|ed|ing)|elevat(?:e|es|ed|ing)|strengthen(?:s|ed|ing)?|amplif(?:y|ies|ied|ying))\s+(?:${WORD}\s+){0,3}?${PRESENCE_EN}`,
        String.raw`(?:strong|active|robust)\s+${PRESENCE_EN}`,
        String.raw`exciting\s+(?:new\s+)?opportunit(?:y|ies)`,
      ]),
      es: wordList([
        String.raw`llev\p{L}*\s+(?:${WORD}\s+){0,4}?al\s+(?:siguiente|pr(?:ó|o\u0301|o)ximo)\s+nivel(?!\s+del?${E})`,
        String.raw`(?:potenci|impuls|fortalec|elev|maximiz|consolid)${VERB_END_ES}(?:l[oa]s?|te|nos|les?)?\s+(?:${WORD}\s+){0,3}?${PRESENCE_ES}`,
        String.raw`presencia\s+(?:digital|online)\s+${STRONG_ES}`,
        String.raw`${STRONG_ES}\s+presencia\s+(?:digital|online)`,
        String.raw`(?:nuevas?\s+)?oportunidad(?:es)?\s+emocionantes?|emocionantes?\s+(?:nuevas?\s+)?oportunidad(?:es)?`,
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Stock marketing phrase. It promises a result and names none.',
    suggestion: 'Say what changes and by how much: "the page loads in 1.6 s", "orders arrive by WhatsApp".',
    source: {
      evidence: ['REPORTADO', 'SÍNTESIS'],
      ref:
        'English, read on the live pages on 4 December 2026: "take to the next level", HubSpot, "65 Examples of Corporate Business Babble" ' +
        '(blog.hubspot.com/marketing/business-babble-translated: "A generic phrase is used when we aren\'t sure what the \'next level\' actually is"), ' +
        'and Fortune, 27 August 2016, on GetVoIP\'s Google Ngram list of irksome cliches, which it heads; "digital presence", Wikipedia, Signs of AI ' +
        'writing, "Undue emphasis on online presence" ("maintains an active / a strong digital presence", "social media presence"); "exciting ' +
        'opportunity", Tracker, "Email Subject Line Tips to Boost Recruiting Outreach". Spanish: the same phrases translated, with no Spanish source',
      section: '11',
    },
    deviation:
      'None of the sources is about generated mail. HubSpot and Fortune list business cliches a person writes too, Wikipedia describes ' +
      'encyclopedia articles, and Tracker recruiting messages, so the rule is level 2 at severity low, like MAIL-04. "Digital presence" ' +
      'counts only after a verb that inflates it or with "strong" or "active", since the bare noun can be a fact ("your digital presence ' +
      'today is one Instagram account"); "maintain" is not such a verb, since keeping a presence up to date is a service, and ' +
      'Wikipedia\'s "maintains an active presence" still counts through "active". "Online" and "social media" are read as the same ' +
      'claim. The Spanish phrases are the English ones translated, as the maintainer decided on 4 December 2026; no Spanish source ' +
      'names them, so they are our own synthesis ' +
      '(SÍNTESIS). "Al otro nivel" is left out, because it is also a floor of a building, and so is a level that "of" or "de" names ' +
      '("the next level of support", "el siguiente nivel del depósito"): it is a floor or a tier, and it costs a miss on "the next level ' +
      'of success". "I hope you\'re doing well" is not here: see MAIL-04.',
    falsePositives: 'A literal level ("take the stairs to the next level") and a writer who promises a measured result in the same sentence.',
    examples: [
      { lang: 'en', fire: 'I can take your business to the next level.', pass: 'The next level of the course opens in March.' },
      { lang: 'en', fire: 'I would love to boost your digital presence.', pass: 'Your digital presence today is one Instagram account.' },
      { lang: 'en', fire: 'I am open to exploring exciting new opportunities.', pass: 'There are new opportunities in the March plan.' },
      { lang: 'es', fire: 'Puedo llevar tu negocio al siguiente nivel.', pass: 'Llevé la caja al siguiente nivel del depósito.' },
      { lang: 'es', fire: 'Quiero potenciar tu presencia digital.', pass: '¿Tenés presencia digital o solo el local?' },
      { lang: 'es', fire: 'Estoy abierta a nuevas oportunidades emocionantes.', pass: 'Hay oportunidades nuevas en el plan de marzo.' },
    ],
  },
];

/** SEG-01: "check in" on someone, not at a hotel, for a flight or of a file. */
const CHECK_IN_REST = String.raw`(?= (?:on|about|with|to see)${E}|[ \t]*(?:[.,!?…\n]|$))`;
/** SEG-01: the verbs of having seen a message, in "solo quería saber si ...". */
const SEEN_ES = String.raw`(?:viste|vio|hab[ií]as? visto|has? visto|pudiste ver|pudo ver)`;
const MESSAGE_ES = '(?:mensaje|correo|mail|e-?mail)';

/**
 * SEG-02: how a follow-up gets to the earlier message, from the start of a clause: "I am following up on",
 * "te escribo por". Only these few words may come between, so "I am writing this and deleting my last
 * message" is not read, and neither is a sentence that has said something else first.
 */
const CLAUSE_START = String.raw`(?:^|[.!?…,:\n])\s{0,3}`;
const FOLLOWS_UP_EN = String.raw`${CLAUSE_START}(?:(?:I|I['’]m|am|we|we['’]re|are|just|wanted|to) ){0,5}(?:(?:follow(?:ing)?[ -]up|circl(?:e|ing) back|check(?:ing)? in|writing|reaching out)(?: again)? (?:on|about|regarding|to)|bump(?:ing)?) `;
const FOLLOWS_UP_ES = String.raw`${CLAUSE_START}(?:(?:te|les?|s[oó]lo|quer[ií]a|(?:hacer|dar)(?:te|les?)?|hago|un|para|escribo|en) ){0,7}(?:seguimiento (?:de|a)|escribo (?:de nuevo )?(?:por|sobre)|retomo) `;
/** SEG-02: the end of a sentence, a paragraph or the text. One line break alone may be a wrapped line that goes on. */
const SENTENCE_END = String.raw`(?=[ \t]*(?:[.!?…]|\r?\n[ \t]*\r?\n)|\s*$)`;

const followUp: Rule[] = [
  {
    kind: 'pattern',
    id: 'SEG-01',
    name: 'Empty follow-up opener',
    lang: 'both',
    level: 2,
    severity: 'low',
    patterns: {
      en: wordList([
        // Not after a past "be": "I was just following up a lead" tells what happened.
        String.raw`(?<!\b(?:was|were|been) )just (?:following up|bumping this|checking in${CHECK_IN_REST})`,
        String.raw`(?:I )?just wanted to (?:follow up|check in${CHECK_IN_REST})`,
        '(?:I )?(?:just )?wanted to bump this',
      ]),
      es: wordList([
        String.raw`s[oó]lo quer[ií]a saber si (?:ya )?(?:l[oa] ${SEEN_ES}|${SEEN_ES}(?:l[oa]| (?:mi|el|este) ${MESSAGE_ES}))`,
        's[oó]lo quer[ií]a (?:hacer|dar)(?:te|le|les)? (?:un )?seguimiento',
        '(?:te|le|les) escribo para (?:hacer|dar)(?:te|le|les)? (?:un )?seguimiento',
        `hago (?:un )?seguimiento de mi (?:propuesta|${MESSAGE_ES})`,
        `retomo mi ${MESSAGE_ES} anterior`,
        'perd[oó]n por molestar(?:te|lo|la|los|las)?',
      ]),
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'Empty follow-up opener. It says that you are writing again, not why.',
    suggestion: 'Open with what the message was about and what is new, or with the question you need answered.',
    source: {
      evidence: ['REPORTADO', 'SÍNTESIS'],
      ref:
        'Read on the live pages on 2 January 2027. English: Grammarly, "How to Write a Follow-Up Email" (grammarly.com/blog/emailing/follow-up-email: ' +
        '"Avoid phrases like “Just following up,” which don’t add new information or give the reader a reason to continue") and "Just Checking In"; ' +
        'LanguageTool on "I just wanted to follow up". Spanish: Reply.io, "Correo de seguimiento" (reply.io/es/blog/correo-de-seguimiento), whose table of ' +
        'empty formulas holds "Solo quería saber si viste mi correo", "Te escribo para dar seguimiento", "Retomo mi mensaje anterior" and "Hago seguimiento de ' +
        'mi propuesta"; Proton on "Perdón por molestar"',
      section: '11',
    },
    deviation:
      'Every source is the blog of a writing, mail or sales tool, and none is about generated text, so the rule is level 2 at severity low, like MAIL-04. ' +
      '"Solo quería hacer un seguimiento" is in no source: it is Reply.io\'s "Te escribo para dar seguimiento" with the opening of its first formula ' +
      '(SÍNTESIS). "Circling back" is left out, since Grammarly offers "I wanted to circle back on the timeline we discussed" as the fix, and so is ' +
      'Reply.io\'s "¿Alguna novedad?", which is also a plain question. "Solo quería saber si" counts only before a verb of having seen the message, ' +
      'because "solo quería saber si el jueves te queda bien" asks something. Grammarly\'s "just bumping this" also counts as "I wanted to bump this".',
    falsePositives: 'A short nudge between people who write every day, and an opener that goes on to name the topic ("Just following up on the March quote").',
    examples: [
      { lang: 'en', fire: 'Just following up on our conversation.', pass: 'Following up on our call, I kept thinking about the season.' },
      { lang: 'en', fire: 'I just wanted to check in.', pass: 'I wanted to circle back on the timeline we discussed.' },
      { lang: 'es', fire: 'Solo quería saber si viste mi correo.', pass: 'Solo quería saber si el jueves te queda bien.' },
      { lang: 'es', fire: 'Te escribo para dar seguimiento.', pass: 'Te escribo por el presupuesto del martes.' },
      { lang: 'es', fire: 'Perdón por molestar.', pass: 'Perdón por la demora.' },
    ],
  },
  {
    kind: 'pattern',
    id: 'SEG-02',
    name: 'Follow-up that does not say what the earlier message was about',
    lang: 'both',
    level: 2,
    severity: 'low',
    patterns: {
      en: String.raw`(?<=${FOLLOWS_UP_EN})(?:my|our) (?:previous|last|earlier) (?:e-?mail|mail|message|note)${SENTENCE_END}`,
      es: String.raw`(?<=${FOLLOWS_UP_ES})mi (?:(?:${MESSAGE_ES}|nota) anterior|[uú]ltim[oa] (?:${MESSAGE_ES}|nota))${SENTENCE_END}`,
    },
    flags: 'giu',
    quoteExempt: true,
    message: 'The follow-up points at an earlier message and does not say what it was about. The reader has to go and look for it.',
    suggestion: 'Name the topic, the date or the request: "the quote for the site", "my mail of 3 March".',
    source: {
      evidence: ['REPORTADO'],
      ref:
        'Read on the live pages on 2 January 2027: Grammarly, "How to Write a Follow-Up Email" (grammarly.com/blog/emailing/follow-up-email: "The opening line ' +
        'should quickly remind the recipient what you’re referring to and why you’re reaching out"); Proton, on reminders ' +
        '(proton.me/es-419/business/blog/follow-up-email: "Responda en un hilo existente o dé algo de contexto en una o dos frases")',
      section: '11',
    },
    deviation:
      'The sources ask for context and give no test. This rule reports one form of the gap: a sentence that follows up on "my previous email" and ends ' +
      'there. The greeting may share the line ("Hi Dana, following up on my previous email."). A follow-up that never mentions the earlier message is not reported, because a topic named in other ' +
      'words cannot be told from a missing one by pattern.',
    falsePositives: 'A reply in the same thread, where the earlier message is right below, and a topic that comes in another sentence or clause.',
    examples: [
      { lang: 'en', fire: 'I am following up on my previous email.', pass: 'I am following up on my previous email about the stock dashboard.' },
      { lang: 'es', fire: 'Te escribo por mi mensaje anterior.', pass: 'Te escribo por mi mensaje anterior sobre el tablero.' },
    ],
  },
  {
    kind: 'structural',
    id: 'SEG-03',
    threshold: '8 words in a row from the earlier message',
    name: 'Follow-up that copies the earlier message',
    lang: 'both',
    level: 2,
    severity: 'medium',
    message: 'The follow-up repeats the earlier message word for word. The reader has that one already.',
    suggestion: 'Name the earlier message in a few words (its date or subject) and say what is new.',
    source: {
      evidence: ['SÍNTESIS'],
      ref: 'Section 11, item 5, and ESP-03 in section 13.1 (no more than 8 words in a row from the job posting); applied to the earlier message',
      section: '11, 13.1',
    },
    deviation:
      'The report sets the 8-word limit for text copied from the job posting. Applying it to the earlier message of a follow-up is this ' +
      "implementation's synthesis. Only prose sentences of the two messages are compared, so the greeting, the sign-off and the name they " +
      'share are not copied text. Words are compared without case or punctuation, with accents composed (NFC), a curly apostrophe read ' +
      'as a straight one and a hyphen read as a space; a run that crosses a sentence end still counts. ' +
      'It needs the earlier message (`previous`, or --previous on the command line) and does nothing without it.',
    falsePositives: 'A quotation of the earlier message that the writer wants on purpose, such as the exact question asked.',
    examples: [
      {
        lang: 'en',
        fire: 'Hi Dana,\n\nLast week I wrote that I rebuilt the stock dashboard for the Rosario branch and cut the refresh.\n\nBest,\nSam',
        pass: 'Hi Dana,\n\nAbout my note of 3 March on the stock dashboard: could we look at it on Thursday?\n\nBest,\nSam',
        previous: 'Hi Dana,\n\nI rebuilt the stock dashboard for the Rosario branch and cut the refresh from 40 minutes to 12.\n\nBest,\nSam',
      },
    ],
  },
];

/**
 * WA-01: Markdown bold and headings. Bold holds text with no space at its edges, so a masked card number
 * ("**** **** 4521") and a power ("2 ** 3") are not bold, and it is not read right inside backticks, which
 * WhatsApp shows as code. One hash is a heading only before a capital, an emoji or a mark, because before a
 * digit, a lowercase word or "De" it is a number sign ("# 4521", "# pedido 4521", "# De pedido").
 */
const WHATSAPP_MARKDOWN = String.raw`(?<![\p{L}\p{N}*\x60])\*{2,3}(?=[^\s*])[^*\n]*(?<=[^\s*])\*{2,3}(?![*\x60])|^#[ \t]+(?=[\p{Lu}\p{Extended_Pictographic}¿¡*])(?!Del?[ \t])|^#{2,6}[ \t]+(?=\S)`;

const whatsapp: Rule[] = [
  {
    kind: 'pattern',
    id: 'WA-01',
    name: 'Markdown that WhatsApp does not format',
    lang: 'both',
    level: 1,
    severity: 'high',
    patterns: { en: WHATSAPP_MARKDOWN, es: WHATSAPP_MARKDOWN },
    flags: 'gmu',
    message: 'Markdown that WhatsApp does not format. The reader sees the extra asterisks or the hashes.',
    suggestion: 'Use one asterisk on each side for bold (*text*), and write a heading as a plain line.',
    source: {
      evidence: ['NORMA'],
      ref:
        'WhatsApp Help Center, "How to format your messages" (faq.whatsapp.com/539178204879377), read on 2 January 2027: "To bold your message, place an ' +
        'asterisk on both sides of the text". It documents italic, bold, strikethrough, monospace, bulleted and numbered lists, quotes and inline code, and no heading',
      section: '4.4',
    },
    deviation:
      'The page lists what WhatsApp formats; that double asterisks and hashes stay on screen follows from their not being on it. The rule takes the place of FMT-01, ' +
      'at the same level, without what WhatsApp does format: a list with "-", "*" or "1." passes. "__text__" passes too, since the design named only these ' +
      'two marks. One hash before a digit, a lowercase word or "De" passes, because "# 4521" and "# de pedido" are order numbers, and so does what sits right inside backticks.',
    falsePositives: 'Code in a block of three backticks over several lines, where a mark is there on purpose.',
    examples: [
      { lang: 'en', fire: 'Here is the **March quote**', pass: 'Here is the *March quote*' },
      { lang: 'es', fire: '# Presupuesto de marzo', pass: '# 4521 es el pedido' },
    ],
  },
  {
    kind: 'structural',
    id: 'WA-03',
    threshold: '0; a list is 2 lines in a row that open with an emoji, one emoji opening two of them',
    name: 'Emoji used as bullets',
    lang: 'both',
    level: 2,
    severity: 'medium',
    message: 'Emoji used as bullets. It turns a chat message into a slide.',
    suggestion: 'Write the items in a sentence, or use a plain "-" list, which WhatsApp formats.',
    source: { evidence: ['REPORTADO'], ref: 'Section 4.4 (emoji as bullets among the format signs)', section: '4.4' },
    deviation:
      'The report names emoji as bullets and gives no test. Here a bullet is an emoji, a keycap number such as 1️⃣ or a flag, that opens a line ' +
      'and is followed by a space and text, on two non-blank lines in a row or more; one such line alone is not a list. A run of such lines ' +
      'is a list only when one emoji opens two of its lines or every opener is a keycap number, so a wave and then a smile, which read as ' +
      'chat, are left alone, and so is a list whose every item has its own emoji. FMT-02 reports ' +
      'every emoji in the other genres, so this rule runs in whatsapp, where FMT-02 is off.',
    falsePositives: 'A status list a team agreed on, such as one check mark per finished task.',
    examples: [{ lang: 'es', fire: 'Te paso lo que falta\n✅ el tablero\n✅ la carga de marzo', pass: 'Te paso lo que falta\n- el tablero\n- la carga de marzo' }],
  },
];

export const GENRE_RULES: readonly Rule[] = [...mail, ...followUp, ...whatsapp];

export const TIER2_BUDGET = 2;

/** A rule of the catalog or of GENRE_RULES, by id. */
export function ruleById(id: string): Rule {
  const rule = RULES.find((r) => r.id === id) ?? GENRE_RULES.find((r) => r.id === id);
  if (!rule) throw new Error(`Unknown rule ${id}`);
  return rule;
}

/** Voseo and tuteo verb forms for REG-01 (section 13.2, extended). */
export const VOSEO = wordList([
  'querés', 'podés', 'tenés', 'sabés', 'sos', 'hacés', 'decís', 'venís', 'pensás', 'necesitás',
  'contame', 'escribime', 'mirá', 'fijate', 'avisame', 'decime',
]);
export const TUTEO = wordList([
  'quieres', 'puedes', 'tienes', 'sabes', 'eres', 'haces', 'dices', 'vienes', 'piensas', 'necesitas',
  'cuéntame', 'escríbeme', 'fíjate', 'avísame', 'dime',
]);
