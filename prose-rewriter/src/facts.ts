/**
 * The fact check of design 4.6, the part code can see: the facts a text states (numbers with their
 * unit, amounts, dates, times, emails, URLs, phones, proper nouns, acronyms, tools and the profile's
 * anchors), the inventory of the original against the CV and the recipient, the rules each edit
 * passes or is reverted by, and the invariant O ⊆ R ⊆ O ∪ C over the whole rewrite.
 *
 * O is the user's original, C the CV plus the recipient plus the profile's extraFacts, R the
 * rewrite. Claims in words ("I led a team") carry no fact this module can read; the line-by-line
 * judge of F5 sees those.
 *
 * Pure: no I/O, no model, no gateway.
 */
import { extractAnchors } from '../../slop-lint/src/lint.ts';
import { addsHiddenForm } from './outputs.ts';
import { asTime, SPECIFIC_PATTERNS } from './specifics.ts';
import { TOP_LEVEL_DOMAINS } from './tlds.ts';
import type { Edit, FactReport, Flag, Lang } from './types.ts';

export const FACT_KINDS = [
  'number', 'amount', 'date', 'time', 'email', 'url', 'phone', 'proper-noun', 'acronym', 'tool', 'anchor',
] as const;
export type FactKind = (typeof FACT_KINDS)[number];

/** One fact as the text writes it, where it sits, and its normalized key, which is what is compared. */
export interface Fact {
  readonly kind: FactKind;
  readonly text: string;
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /**
   * A capitalized first word of a sentence that nothing else shows to be a name: it may be a name
   * ("Google me pidió") or an ordinary word. Only read with ExtractOptions.openings, and compared
   * as a word in any case, so the same word in lower case anywhere backs it.
   */
  readonly opening?: true;
}

export interface ExtractOptions {
  readonly lang: Lang;
  /** The profile's anchors (RewriteInput.profile.anchors): terms that count as facts. */
  readonly anchors?: readonly string[];
  /**
   * Keys of names read elsewhere (in O, C or the other side of an edit). A sentence's first word
   * with one of these keys is a name there too. The names the text itself states mid-sentence
   * always count.
   */
  readonly knownNames?: ReadonlySet<string>;
  /** Also read an unknown capitalized first word as a possible name (Fact.opening). */
  readonly openings?: boolean;
  /**
   * The list markers of the original ("1.", "b)", "IV."), as listMarkersOf() reads them. A marker
   * with nothing after it, or a letter or roman one, counts as a marker only when it is one of
   * these. Left out, extract() reads them from the text it is given.
   */
  readonly listMarkers?: ReadonlySet<string>;
}

/** What C is made of, kept apart so the inventory can tell a CV fact from one about the recipient. */
export interface FactSources {
  readonly cv: string;
  readonly recipient?: readonly string[];
  readonly extraFacts?: readonly string[];
}

const { TIME, URL_LIKE, NUMBER, PLACEHOLDER_ANY } = SPECIFIC_PATTERNS;

/** Word boundaries that know accented letters, as slop-lint/src/regex.ts defines them. */
const B = String.raw`(?<![\p{L}\p{N}])`;
const E = String.raw`(?![\p{L}\p{N}\p{M}])`;
const NUM = String.raw`\d+(?:[.,]\d+)*`;
const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');

const CURRENCY: Readonly<Record<string, string>> = {
  'us$': 'USD', 'u$s': 'USD', usd: 'USD', 'dólares': 'USD', dolares: 'USD', dollars: 'USD',
  ars: 'ARS', pesos: 'ARS', eur: 'EUR', '€': 'EUR', euros: 'EUR', $: '$',
};
/**
 * A magnitude written after a number, as powers of ten: "1,2 millones", "USD 1.2k", "2.5 billion".
 * A Spanish "billón" is a million millions; an English "billion", a thousand millions.
 */
const MAGNITUDES: Readonly<Record<string, number>> = {
  k: 3, K: 3, mil: 3, thousand: 3, M: 6, MM: 6, mill: 6, 'millón': 6, millon: 6, millones: 6, million: 6, millions: 6,
  bn: 9, billion: 9, billions: 9, 'billón': 12, billon: 12, billones: 12,
};
const MAG = String.raw`(${Object.keys(MAGNITUDES).sort((a, b) => b.length - a.length).join('|')})${E}`;
const AMOUNT_BEFORE = new RegExp(String.raw`(?<![\p{L}\p{N}])(US\$|U\$S|u\$s|USD|ARS|EUR|€|\$)\s?(${NUM})(?:\s?${MAG})?`, 'gu');
const AMOUNT_AFTER = new RegExp(String.raw`(?<!\d)(?<!\d[.,])(${NUM})(?:\s?${MAG}(?:\s+de)?)?\s?((?i:USD|ARS|EUR|€|dólares|dolares|dollars|pesos|euros))${E}`, 'gu');
const NUMBER_MAGNITUDE = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(${NUM})\s?${MAG}`, 'gu');
/** "9 am", "3 p.m.": a 12-hour time on the hour. */
const HOUR_AMPM = new RegExp(String.raw`${B}(\d{1,2})\s?([ap])\.?\s?m\.?(?![\p{L}\p{N}])`, 'giu');
const WEEKDAYS_ES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
/** A run of digits with separators long enough to be a phone; isPhone() decides. */
const PHONE = /\+?\(?\d[\d ().-]{7,}\d/gu;

/**
 * Whether a run of digits is a phone: 9 digits or more, and an international "+", an area code
 * in parentheses, or groups the way phones are written (one of 4 digits or more, after a group of
 * 3 or more, or one unbroken run). A list of sizes ("36 38 40 42 44") or of years
 * ("2018-2020-2022") is not a phone.
 */
function isPhone(raw: string): boolean {
  const groups = raw.match(/\d+/gu) ?? [];
  if (groups.join('').length < 9) return false;
  if (raw.startsWith('+') || raw.startsWith('(')) return true;
  if (groups.length > 1 && groups.every((g) => /^(?:19|20)\d\d$/u.test(g))) return false;
  return groups.length === 1 || (groups.some((g) => g.length >= 4) && groups.filter((g) => g.length >= 3).length >= 2);
}

/** Words before a day and month that make it a date: "el 3/4", "on 3/4". */
const DATE_CUE = /(?:^|[^\p{L}])(?:el|del|al|desde|hasta|para|on|by|until|from|to|the|since|before|after)\s+$/iu;

/**
 * Whether a day and month with no year is a fraction instead: "24/7" always, and a smaller
 * number over 10 or less ("1/2", "3/4") unless a word before it makes it a date ("el 3/4").
 */
function isFraction(a: number, b: number, before: string): boolean {
  if (a === 24 && b === 7) return true;
  return a < b && b <= 10 && !DATE_CUE.test(before);
}

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAY = new RegExp(String.raw`${B}(${[...WEEKDAYS_ES, 'miercoles', 'sabado', ...WEEKDAYS_EN].join('|')})${E}`, 'giu');
const weekdayOf = (name: string): number => {
  const lower = name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const es = WEEKDAYS_ES.map((d) => d.normalize('NFD').replace(/\p{M}/gu, '')).indexOf(lower);
  return es >= 0 ? es + 1 : WEEKDAYS_EN.findIndex((d) => d.toLowerCase() === lower) + 1;
};
/**
 * Frequent first words of a sentence that are never a name: articles, pronouns, prepositions,
 * conjunctions, adverbs, greetings and the verbs job-search texts open with. A capitalized first
 * word outside these lists, and without a verb or adverb ending, is read as a possible name.
 */
const OPENERS: Readonly<Record<Lang, ReadonlySet<string>>> = {
  es: new Set([
    'el', 'la', 'los', 'las', 'lo', 'un', 'una', 'unos', 'unas', 'yo', 'tú', 'vos', 'usted', 'ustedes', 'nosotros', 'nosotras', 'ellos', 'ellas', 'él', 'ella',
    'me', 'te', 'se', 'nos', 'le', 'les', 'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'nuestro', 'nuestra', 'nuestros', 'nuestras',
    'este', 'esta', 'estos', 'estas', 'ese', 'esa', 'esos', 'esas', 'esto', 'eso', 'aquel', 'aquella', 'ante', 'bajo', 'con', 'contra', 'de', 'del',
    'desde', 'durante', 'en', 'entre', 'hacia', 'hasta', 'mediante', 'para', 'por', 'según', 'sin', 'sobre', 'tras', 'al', 'ni', 'pero', 'sino',
    'aunque', 'porque', 'pues', 'que', 'como', 'cuando', 'donde', 'mientras', 'si', 'sí', 'no', 'ya', 'también', 'tampoco', 'además', 'así',
    'entonces', 'luego', 'después', 'antes', 'ahora', 'hoy', 'mañana', 'ayer', 'acá', 'aquí', 'allá', 'allí', 'ahí', 'muy', 'más', 'menos',
    'todo', 'todos', 'toda', 'todas', 'cada', 'otro', 'otra', 'otros', 'otras', 'algo', 'alguien', 'nada', 'nadie', 'mucho', 'muchos', 'mucha',
    'muchas', 'poco', 'pocos', 'poca', 'pocas', 'varios', 'varias', 'algún', 'alguno', 'alguna', 'algunos', 'algunas', 'ningún', 'ninguna',
    'qué', 'cómo', 'cuándo', 'dónde', 'quién', 'quiénes', 'cuál', 'cuáles', 'cuánto', 'cuántos', 'hola', 'gracias', 'saludos', 'abrazo', 'buen',
    'buenas', 'buenos', 'estimado', 'estimada', 'estimados', 'estimadas', 'querido', 'querida', 'perdón', 'disculpá', 'disculpe', 'ok', 'bueno',
    'dale', 'listo', 'che', 'atentamente', 'cordialmente', 'quiero', 'quisiera', 'tengo', 'puedo', 'busco', 'trabajo', 'soy', 'estoy', 'es',
    'son', 'está', 'están', 'hay', 'fue', 'era', 'sé', 'hice', 'hago', 'armo', 'uso', 'llevo', 'ofrezco', 'adjunto', 'escribo', 'envío', 'mando',
    'paso', 'cuento', 'agradezco', 'espero', 'creo', 'pienso', 'necesito', 'vivo', 'sigo', 'tenés', 'podés', 'querés', 'mirá', 'fijate',
    'avisame', 'contame', 'escribime', 'decime', 'recibe', 'tiene', 'puede', 'hace', 'sirve', 'incluye', 'permite',
    'solo', 'sólo', 'cualquier', 'cualquiera', 'quedo',
    // Connectors and stock phrases a slop sentence opens with (found by the D3 cases).
    'asimismo', 'cabe', 'juntos', 'juntas', 'será', 'sería', 'quería', 'quisiéramos', 'muchísimas', 'muchísimo', 'asunto', 'nota',
  ]),
  en: new Set([
    'the', 'a', 'an', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'this', 'that',
    'these', 'those', 'there', 'here', 'and', 'or', 'but', 'nor', 'so', 'yet', 'if', 'when', 'while', 'because', 'as', 'since', 'although',
    'though', 'then', 'also', 'however', 'still', 'now', 'today', 'tomorrow', 'yesterday', 'please', 'thanks', 'thank', 'hi', 'hello', 'hey',
    'dear', 'yes', 'no', 'not', 'in', 'on', 'at', 'by', 'for', 'from', 'to', 'with', 'without', 'of', 'about', 'after', 'before', 'during',
    'over', 'under', 'into', 'through', 'between', 'all', 'any', 'each', 'every', 'some', 'many', 'most', 'more', 'much', 'other', 'another',
    'both', 'few', 'several', 'what', 'who', 'which', 'where', 'why', 'how', 'ok', 'okay', 'well', 'best', 'kind', 'regards', 'sincerely',
    'cheers', 'is', 'are', 'was', 'were', 'am', 'be', 'have', 'has', 'had', 'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should',
    'may', 'might', 'must', 'let', 'one', 'just', 'only', 'even', 'again', 'yours', 'sure', 'happy', 'glad', 'looking', 'attached',
    // Contractions, connectors and sign-offs a slop sentence opens with (found by the D3 cases).
    "let's", "it's", "that's", "here's", "there's", "what's", 'let’s', 'it’s', 'that’s', 'here’s', 'there’s', 'what’s', 'furthermore',
    'moreover', 'additionally', 'besides', 'otherwise', 'whether', 'throughout', 'ultimately', 'overall', 'indeed', 'warm', 'warmest',
    'subject',
  ]),
};
/**
 * The verbs, nouns and adjectives job-search texts open a sentence, a list item or a subject line
 * with, which OPENERS and the endings below do not cover: infinitives ("Optimizar"), first persons
 * ("Comparto"), short or irregular past forms ("Vi", "Rehice", "Built", "Got"), imperatives and
 * the nouns that head a list item ("Soluciones a medida", "Proven track record").
 *
 * Why: the live eval of 17/11 and the fact-check probe read these as possible names, so a rewrite
 * that changed or cut one was reverted as a lost or invented fact (about 420 false alarms over the
 * 147 cases). A list, not an ending, because the endings of these words are the endings of common
 * names too: -ar (Aguilar, Escobar, Oscar, Pilar), -er (Javier, Walter), -o (Gonzalo, Camilo),
 * -miento (Sarmiento). Words that are also common names or surnames stay out (Will, Mark, Grant,
 * Drew, Hope, Rosa, Paz, Luna, Claro, Leo), so a name invented at a line start is still caught.
 * The list only says a word may be ordinary: a name the CV or the original states is still that
 * name when it opens a line ("Make and n8n", "- Éxito: tienda online").
 */
const ORDINARY: Readonly<Record<Lang, ReadonlySet<string>>> = {
  es: new Set([
    // Infinitives.
    'optimizar', 'liderar', 'potenciar', 'mejorar', 'gestionar', 'desarrollar', 'implementar', 'diseñar', 'crear', 'ayudar', 'impulsar',
    'transformar', 'coordinar', 'construir', 'ofrecer', 'brindar', 'aportar', 'generar', 'lograr', 'aumentar', 'reducir', 'acompañar',
    'colaborar', 'trabajar', 'aprender', 'escalar', 'migrar', 'integrar', 'mantener', 'resolver', 'atender', 'asesorar', 'entregar',
    'conectar', 'asegurar', 'contar', 'hablar', 'ver', 'saber', 'sumar', 'armar', 'hacer', 'llevar', 'seguir', 'crecer', 'buscar',
    'encontrar', 'charlar', 'revisar', 'probar', 'usar', 'aplicar', 'postular', 'escribir', 'responder', 'enviar', 'mandar', 'agendar',
    'actualizar', 'configurar', 'programar', 'documentar', 'capacitar', 'planificar', 'medir', 'cobrar', 'facturar', 'vender', 'contratar',
    'dar', 'tener', 'poder', 'ser', 'estar', 'empezar', 'comenzar', 'terminar', 'cerrar', 'abrir', 'recibir', 'leer', 'conocer', 'entender',
    'explorar', 'descubrir', 'innovar', 'revolucionar', 'elevar', 'fortalecer', 'fomentar', 'dirigir', 'supervisar', 'administrar',
    // First persons, short and irregular pasts, plurals and imperatives.
    'comparto', 'disfruto', 'ayudo', 'prefiero', 'mantengo', 'confirmo', 'desarrollo', 'gestiono', 'coordino', 'lidero', 'brindo', 'aporto',
    'sumo', 'programo', 'conozco', 'manejo', 'domino', 'hablo', 'aprendo', 'entiendo', 'propongo', 'recomiendo', 'valoro', 'considero',
    'veo', 'vengo', 'vuelvo', 'estudio', 'administro', 'automatizo', 'migro', 'entrego', 'reviso', 'respondo', 'comento', 'aviso', 'retomo',
    'consulto', 'vi', 'rehice', 'tuve', 'dije', 'pude', 'quise', 'supe', 'vine', 'puse', 'traje', 'fui', 'hizo', 'tuvo', 'pudo', 'dijo',
    'saben', 'tarda', 'tardan', 'tenemos', 'sabemos', 'podemos', 'queremos', 'necesitamos', 'buscamos', 'ofrecemos', 'contamos', 'parece',
    'funciona', 'anda', 'cuesta', 'probalo', 'ignorá', 'revisá', 'contá', 'pasame', 'mandame', 'llamame', 'escribí', 'avisá',
    // Nouns and adjectives that head a list item or a subject line.
    'soluciones', 'mantenimiento', 'diseño', 'velocidad', 'búsqueda', 'pasión', 'presupuesto', 'propuesta', 'sinergias', 'sitio', 'sitios',
    'formulario', 'desarrolladora', 'desarrollador', 'formada', 'formado', 'experiencia', 'habilidades', 'resultados', 'logros', 'objetivo',
    'objetivos', 'perfil', 'servicios', 'servicio', 'herramientas', 'tecnologías', 'idiomas', 'referencias', 'disponibilidad', 'contacto',
    'tarifa', 'tarifas', 'plazo', 'plazos', 'alcance', 'entrega', 'entregas', 'soporte', 'consultoría', 'gestión', 'análisis', 'calidad',
    'compromiso', 'liderazgo', 'proyectos', 'proyecto', 'clientes', 'cliente', 'equipo', 'página', 'ventas', 'seguimiento', 'reunión',
    'llamada', 'ejemplo', 'ejemplos', 'precio', 'precios', 'costo', 'horario', 'pedido', 'pedidos', 'mejoras', 'ideas', 'opciones',
    'beneficios', 'ventajas', 'recordatorio', 'respuesta', 'pregunta', 'dudas', 'copias', 'seguridad', 'rendimiento', 'oportunidad',
    'oportunidades', 'valor', 'enfoque', 'visión', 'estrategia', 'crecimiento', 'éxito', 'excelencia', 'impacto', 'conocimiento',
    'conocimientos', 'gracias', 'genial', 'perfecto', 'excelente', 'increíble', 'nuevo', 'nueva', 'ideal', 'seguro', 'rápido', 'simple',
    'mejor', 'mismo', 'misma', 'igual', 'encantada', 'encantado', 'interesada', 'interesado', 'apasionada', 'apasionado', 're', 'rv', 'fwd',
  ]),
  en: new Set([
    // Irregular pasts, base forms and imperatives.
    'built', 'got', 'made', 'led', 'ran', 'grew', 'wrote', 'drove', 'brought', 'taught', 'began', 'kept', 'found', 'saw', 'became', 'spent',
    'sent', 'met', 'took', 'gave', 'put', 'set', 'cut', 'won', 'thought', 'felt', 'knew', 'went', 'came', 'left', 'sold', 'told', 'said',
    'heard', 'held', 'paid', 'chose', 'rebuilt', 'allow', 'enjoy', 'want', 'need', 'help', 'ignore', 'imagine', 'note', 'love', 'feel',
    'think', 'know', 'believe', 'check', 'see', 'find', 'reach', 'join', 'apply', 'build', 'create', 'design', 'develop', 'deliver', 'manage',
    'improve', 'increase', 'reduce', 'launch', 'scale', 'optimize', 'ship', 'own', 'write', 'keep', 'make', 'take', 'get', 'give', 'send',
    'share', 'tell', 'ask', 'call', 'meet', 'talk', 'look', 'follow', 'contact', 'reply', 'attach', 'review', 'consider', 'explore',
    'discover', 'unlock', 'elevate', 'transform', 'revolutionize', 'empower', 'leverage', 'boost', 'streamline', 'maximize', 'searches',
    'sounds', "they'd", "they're", "they've", "we're", "we've", "we'd", "you're", "you've", "you'd", "he's", "she's", "i'd", 'they’d',
    'they’re', 'we’re', 'you’re',
    // Nouns and adjectives that head a list item or a subject line.
    'below', 'above', 'proven', 'strong', 'passion', 'cutting-edge', 'congrats', 'congratulations', 'fancy', 'great', 'key', 'laptop',
    'pressure', 'quick', 're', 'fwd', 'right', 'short', 'tools', 'reference', 'references', 'support', 'free', 'results', 'experience',
    'skills', 'summary', 'objective', 'profile', 'services', 'education', 'availability', 'rates', 'timeline', 'scope', 'delivery',
    'proposal', 'quote', 'budget', 'overview', 'highlights', 'achievements', 'responsibilities', 'background', 'focus', 'goal', 'goals',
    'impact', 'value', 'solutions', 'expertise', 'quality', 'speed', 'performance', 'security', 'maintenance', 'development', 'leadership',
    'teamwork', 'excellent', 'amazing', 'awesome', 'perfect', 'absolutely', 'definitely', 'certainly', 'honestly', 'actually', 'ha', 'haha',
  ]),
};
/**
 * Endings of nouns and verbs no common name shares: "Transformación", "Comunicación", "Automatizar",
 * "Communication". The names among them are left out by NAMES_WITH_ORDINARY_ENDING.
 */
const ORDINARY_ENDING: Readonly<Record<Lang, RegExp>> = { es: /(?:ción|sión|ciones|siones|izar)$/iu, en: /(?:tion|sion|tions|sions|ness|ize|izes)$/iu };
const NAMES_WITH_ORDINARY_ENDING = new Set([
  'concepción', 'asunción', 'encarnación', 'ascensión', 'purificación', 'consolación', 'anunciación',
  // Tools, brands and names with an English noun ending (review of 17/11: "Notion" was not read).
  'notion', 'fusion', 'motion', 'vision', 'mission', 'ness', 'nation', 'version', 'passion',
]);
/** Endings of verbs and adverbs, never of a name: "Armé", "Llegó", "buscando", "Built", "Leading", "Quickly". */
const NOT_A_NAME: Readonly<Record<Lang, RegExp>> = { es: /(?:[éó]|ando|iendo|mente)$/iu, en: /(?:ed|ing|ly)$/iu };
/** First names with a past-verb ending: "José me pasó tu contacto" names José, unlike "Armé el sitio". */
const NAMES_WITH_VERB_ENDING = new Set(['josé', 'noé', 'rené', 'salomé', 'zoé', 'chloé', 'andré']);
/**
 * Words that follow a verb and never a name: "Relevar el sitio", "Audit the plugins". A name opening
 * a sentence is followed by its verb ("Escobar revisó"), so a capitalized word followed by one of
 * these reads as a verb whatever the verb, which a closed list of verbs cannot promise.
 */
const DETERMINER_AFTER: Readonly<Record<Lang, RegExp>> = {
  es: /^[ \t]+(?:el|la|los|las|un|una|unos|unas|mi|mis|tu|tus|su|sus|nuestr[oa]s?|este|esta|estos|estas|cada|todos|todas)(?![\p{L}\p{N}])/u,
  en: /^[ \t]+(?:the|a|an|my|our|your|their|this|these|those|every|each|all)(?![\p{L}\p{N}])/u,
};
/**
 * Endings of a finite verb that surnames share ("Hablamos" and "Ramos", "Pudiste" and "Batiste"),
 * so they count only on the first word of a question or exclamation, which opens with a verb far
 * more often than with a name: "¿Pudiste ver el presupuesto?", "¿Hablamos el martes?".
 */
const VERB_AFTER_MARK: Readonly<Record<Lang, RegExp | undefined>> = { es: /(?:[aei]mos|[ai]ste)$/iu, en: undefined };
const FIRST_PERSON_EN = new Set(['I', "I'm", "I've", "I'd", "I'll", 'I’m', 'I’ve', 'I’d', 'I’ll']);
/** The first word of a sentence, as slop-lint's words() reads words. */
const FIRST_WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/u;

const monthOf = (name: string): number => {
  const lower = name.toLowerCase();
  const es = MONTHS_ES.indexOf(lower === 'setiembre' ? 'septiembre' : lower);
  return es >= 0 ? es + 1 : MONTHS_EN.findIndex((m) => m.toLowerCase() === lower) + 1;
};
const DATE_ISO = /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/gu;
const DATE_NUMERIC = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/gu;
const DATE_ES = new RegExp(
  String.raw`${B}(?:(\d{1,2})\s+de\s+)?(${[...MONTHS_ES, 'setiembre'].join('|')})(?:\s+(?:de|del)\s+(\d{4}))?${E}`,
  'giu',
);
// English month names are read with their capital only: "may" is a verb far more often than a month.
const DATE_EN = new RegExp(
  String.raw`${B}(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?(${MONTHS_EN.join('|')})(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?(?:,?\s+(\d{4}))?(?![\p{L}\p{N}])`,
  'gu',
);
/** "a las 18 hs": the Argentine way to write a time on the hour. */
const HOUR_HS = new RegExp(String.raw`${B}(\d{1,2})\s?hs${E}`, 'giu');
/** "a las 15 h": after "las", an hour; elsewhere "15 h" is a duration. */
const HOUR_H = new RegExp(String.raw`(?<=${B}las\s{1,3})(\d{1,2})\s?h${E}`, 'giu');

/**
 * An email address, as SPECIFIC_PATTERNS.EMAIL reads it, with letters outside ASCII too ("josé@sosa.example",
 * "ana@diseño.com.ar"), and only from the start of its run, so a long word is not read again from
 * each of its letters.
 */
const ADDRESS = /(?<![\p{L}\p{N}\p{M}_.+-])[\p{L}\p{N}\p{M}_.+-]+@[\p{L}\p{N}\p{M}_-]+(?:\.[\p{L}\p{N}\p{M}_-]+)+/gu;
/** A profile's handle, "@valesosa.web". Not "@Contoso", read as the name it holds, nor the scope of a package ("@n8n/chat"). */
const HANDLE = /(?<![\p{L}\p{N}\p{M}_.@])@[a-z_](?:[a-z0-9_.-]*[a-z0-9_])?(?![\p{L}\p{N}\p{M}_]|\/[\p{L}\p{N}])/gu;
/**
 * Where a host may start: not inside a word, an address or a path, nor after the "." or "-" that
 * joins it to a word. After ":", "//", ":/", "..." or a "-" of its own it may: "web:evil.xyz",
 * "https:/evil.xyz" and "-evil.xyz" show the reader a link.
 */
const HOST_START = String.raw`(?=[a-z0-9])(?<![\p{L}\p{N}@])(?<!(?<!\.)\.)(?<![\p{L}\p{N}]-+)(?<!(?<![:/])\/)`;
/**
 * A domain written without "http" or "www" (URL_LIKE needs one): "calder-systems.example",
 * "valeria-sosa.com.ar", "bit.ly/vs-pf", "evil.xyz?r=abc". Lower case only, and a known top-level
 * domain or a path, a query or a fragment after it, so "Node.js", "config.ts" and "ASP.NET" stay
 * what they are. Why: the probe of 17/11 dropped "calder-systems.example" from en-email-good-3 and
 * the invariant held; the audit of 13/12 found that an edit could add "bit.ly/...", "linktr.ee/..."
 * or "evil.xyz?..." and stay, since those top-level domains were not on the list.
 */
const DOMAIN = new RegExp(
  String.raw`${HOST_START}(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:(?:${[
    'com', 'net', 'org', 'io', 'dev', 'app', 'ai', 'co', 'me', 'info', 'tech', 'site', 'online', 'store', 'shop', 'edu', 'gov', 'example',
    'ar', 'es', 'mx', 'cl', 'uy', 'pe', 'br', 'uk', 'us',
  ].join('|')})(?![\p{L}\p{N}-])(?:\/[^\s]*)?|[a-z]{2,63}(?:\/[^\s]*|[?#](?=[^\s.,;:)?!])[^\s]*))`,
  'gu',
);
/**
 * A bare host DOMAIN does not read, such as "vsosa.design" or "linktr.ee": the last label must be a
 * top-level domain (tlds.ts) and not one that is also a common file extension, so "setup.py",
 * "build.sh", "notes.md" and "fotos.zip" stay file names. The price: a bare host on one of those
 * domains is still no fact. Why: the review of 13/12 wrote "vsosa.design" through an instruction to
 * a model, and the edit stayed.
 */
const BARE_HOST = new RegExp(String.raw`${HOST_START}(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,63})(?![\p{L}\p{N}-])`, 'gu');
const FILE_EXTENSIONS: ReadonlySet<string> = new Set(['cc', 'java', 'map', 'md', 'mk', 'ml', 'mov', 'pl', 'ps', 'pub', 'py', 'rs', 'sh', 'so', 'tf', 'zip']);
/** A link behind a scheme other than http and https, which URL_LIKE reads: "hxxps://", "ftp://". */
const OTHER_SCHEME = /(?<![\p{L}\p{N}+.-])[a-z][a-z0-9+.-]*:\/\/\S+/giu;
const SCHEME = /^[a-z]+:\/\//u;
/** A link's key: its scheme and host in lower case and the rest as written, since a path has a case ("bit.ly/3xYzAb"). */
const linkKey = (link: string): string => link.replace(/^(?:[^/?#]*:\/\/)?[^/?#]*/u, (host) => host.toLowerCase()).replace(/\/$/u, '');

/** Units kept with their number, one key per unit in both languages ("9 hours" and "9 horas" are "9 h"). */
const UNITS: Readonly<Record<string, string>> = {
  '%': '%', s: 's', seg: 's', segundo: 's', segundos: 's', sec: 's', second: 's', seconds: 's', ms: 'ms',
  h: 'h', hora: 'h', horas: 'h', hour: 'h', hours: 'h', hrs: 'h', min: 'min', minuto: 'min', minutos: 'min', minute: 'min', minutes: 'min',
  'día': 'd', 'días': 'd', dia: 'd', dias: 'd', day: 'd', days: 'd', semana: 'wk', semanas: 'wk', week: 'wk', weeks: 'wk',
  mes: 'mo', meses: 'mo', month: 'mo', months: 'mo', 'año': 'y', 'años': 'y', year: 'y', years: 'y',
  km: 'km', kg: 'kg', kb: 'KB', mb: 'MB', gb: 'GB', tb: 'TB', x: 'x', 'por ciento': '%', percent: '%', 'per cent': '%',
};
const UNIT = new RegExp(
  String.raw`^\s?(%|(?:${Object.keys(UNITS).filter((u) => u !== '%').sort((a, b) => b.length - a.length).map((u) => u.replace(' ', String.raw`\s+`)).join('|')})${E})`,
  'iu',
);
/** A currency written after a number in words: "dos mil pesos". */
const CURRENCY_AFTER = new RegExp(String.raw`^(?:\s+de)?\s?(USD|ARS|EUR|€|dólares|dolares|dollars|pesos|euros)${E}`, 'iu');
/**
 * A token with letters and digits, such as n8n, S3 or GPT-4: a name, not a number, unless it is a
 * number and its unit ("6s") or an ordinal ("1st").
 */
const ALNUM = /(?<![\p{L}\p{N}-])(?=[\p{L}\p{N}-]*\p{L})(?=[\p{L}\p{N}-]*\p{N})[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*(?![\p{L}\p{N}-])/gu;

/** The number words slop-lint counts as anchors, as numbers. "una", "one", "half" and "medio" are not anchors there. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
  quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, ciento: 100, mil: 1000, 'millón': 1_000_000,
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, million: 1_000_000,
};

/**
 * Every number word below a thousand, compounds included, with its value. slop-lint's list stops
 * at a few round numbers; a fact check has to read "veinticinco" and "two hundred and five" too.
 */
const SMALL_NUMBERS: Readonly<Record<Lang, Readonly<Record<string, number>>>> = {
  es: {
    cero: 0, uno: 1, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
    once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, 'dieciséis': 16, dieciseis: 16, diecisiete: 17, dieciocho: 18,
    diecinueve: 19, veinte: 20, veintiuno: 21, 'veintiún': 21, veintiun: 21, veintiuna: 21, 'veintidós': 22, veintidos: 22,
    'veintitrés': 23, veintitres: 23, veinticuatro: 24, veinticinco: 25, 'veintiséis': 26, veintiseis: 26, veintisiete: 27,
    veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
    noventa: 90, cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
    cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600,
    setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
  },
  en: {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
    forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  },
};
/** Multipliers that close a group: "mil", "millón", "thousand", "million". "hundred" multiplies the group itself. */
const BIG_NUMBERS: Readonly<Record<Lang, Readonly<Record<string, number>>>> = {
  es: { mil: 1000, 'millón': 1_000_000, millon: 1_000_000, millones: 1_000_000 },
  en: { thousand: 1000, million: 1_000_000, millions: 1_000_000 },
};
/** Articles that are a number only before a multiplier ("un millón"), and "ciento" only before another number. */
const WEAK_NUMBERS = new Set(['un', 'una', 'one', 'ciento']);

/** The place of a number below a thousand, to tell "treinta y cinco" (one number) from "dos tres" (two). */
const placeOf = (n: number): number => (n >= 100 ? 3 : n >= 30 || n === 20 ? 2 : 1);

interface NumberRun {
  readonly start: number;
  readonly end: number;
  readonly value: number;
}

/**
 * The numbers a text writes in words, each run of number words read as one number ("mil
 * quinientos" is 1500, "treinta y cinco" is 35), on the masked text so nothing read before is
 * read again. A word joins the run only where the number goes on: "dos tres" is two numbers.
 */
function numberWordRuns(text: string, lang: Lang): NumberRun[] {
  const small = SMALL_NUMBERS[lang];
  const big = BIG_NUMBERS[lang];
  const connector = lang === 'es' ? 'y' : 'and';
  const tokens = [...text.matchAll(/\p{L}+(?:-\p{L}+)*/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length, word: m[0].toLowerCase() }));
  const parts = (word: string): string[] => (lang === 'en' ? word.split('-') : [word]);
  const isNumberWord = (p: string): boolean => small[p] !== undefined || big[p] !== undefined || (lang === 'en' && p === 'hundred');
  const spaceBetween = (a: { end: number }, b: { start: number }): boolean => /^\s+$/u.test(text.slice(a.end, b.start));
  const out: NumberRun[] = [];
  let i = 0;
  while (i < tokens.length) {
    const first = tokens[i] as { start: number; end: number; word: string };
    if (!parts(first.word).every(isNumberWord)) {
      i++;
      continue;
    }
    let total = 0;
    let group = 0;
    let place = 4; // the place of the last word below a hundred or of "hundred"; 4: none yet in this group
    let lastBig = Infinity;
    const used: string[] = [];
    let end = first.end;
    let j = i;
    // One word (or hyphenated part) at a time, while the number goes on.
    const accept = (p: string): boolean => {
      const value = small[p];
      if (value !== undefined) {
        if (placeOf(value) >= place) return false;
        group += value;
        place = placeOf(value);
      } else if (p === 'hundred') {
        if (group >= 100) return false;
        group = (group === 0 ? 1 : group) * 100;
        place = 3;
      } else {
        const m = big[p] as number;
        if (m >= lastBig) return false;
        total += (group === 0 ? 1 : group) * m;
        group = 0;
        place = 4;
        lastBig = m;
      }
      used.push(p);
      return true;
    };
    for (; j < tokens.length; j++) {
      const t = tokens[j] as { start: number; end: number; word: string };
      if (j > i && !spaceBetween(tokens[j - 1] as { end: number }, t)) break;
      if (j > i && t.word === connector) {
        const next = tokens[j + 1];
        const joins = lang === 'es' ? place === 2 : place === 3 || lastBig < Infinity;
        if (!joins || next === undefined || small[next.word] === undefined || !spaceBetween(t, next)) break;
        continue;
      }
      const ps = parts(t.word);
      if (!ps.every(isNumberWord)) break;
      const saved = { total, group, place, lastBig, n: used.length };
      if (!ps.every(accept)) {
        ({ total, group, place, lastBig } = saved);
        used.length = saved.n;
        break;
      }
      end = t.end;
    }
    // An article is a number only before a multiplier ("un millón", "one hundred"), and "ciento"
    // only before another number ("ciento veinte"; "por ciento" is a unit).
    const head = used[0] ?? '';
    const multiplierNext = used[1] !== undefined && (big[used[1]] !== undefined || used[1] === 'hundred');
    if (WEAK_NUMBERS.has(head) && (head === 'ciento' ? used.length === 1 : !multiplierNext)) {
      i++;
      continue;
    }
    out.push({ start: first.start, end, value: total + group });
    i = j;
  }
  return out;
}

/**
 * A number as one canonical string. Spanish groups thousands with "." and writes decimals with ",",
 * English the other way round; a separator followed by anything but three digits is a decimal in
 * both. "1.200" (es) and "1,200" (en) are "1200"; "4,1" and "4.1" are "4.1".
 */
export function canonicalNumber(raw: string, lang: Lang): string {
  const parts = raw.split(/([.,])/u);
  const groups = parts.filter((_, i) => i % 2 === 0);
  const seps = parts.filter((_, i) => i % 2 === 1);
  let integer = groups.join('');
  let decimals = '';
  if (seps.length > 0) {
    const last = seps.length - 1;
    const lastGroup = groups[groups.length - 1] ?? '';
    const thousandsSep = lang === 'es' ? '.' : ',';
    const mixed = new Set(seps).size > 1;
    const decimal = mixed || lastGroup.length !== 3 || (seps.length === 1 && seps[last] !== thousandsSep);
    if (decimal) {
      integer = groups.slice(0, -1).join('');
      decimals = lastGroup;
    }
  }
  integer = integer.replace(/^0+(?=\d)/u, '');
  decimals = decimals.replace(/0+$/u, '');
  return decimals === '' ? integer : `${integer}.${decimals}`;
}

/** A canonical number times a power of ten, in the same canonical form: scale("1.2", 6) is "1200000". */
function scale(n: string, exp: number): string {
  const [int = '', dec = ''] = n.split('.');
  const digits = int + dec.padEnd(exp, '0');
  const whole = digits.slice(0, int.length + exp).replace(/^0+(?=\d)/u, '');
  const rest = digits.slice(int.length + exp).replace(/0+$/u, '');
  return rest === '' ? whole : `${whole}.${rest}`;
}
const scaled = (raw: string, magnitude: string | undefined, lang: Lang): string =>
  scale(canonicalNumber(raw, lang), magnitude === undefined ? 0 : (MAGNITUDES[magnitude] ?? 0));

const pad = (n: number): string => String(n).padStart(2, '0');
const year = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y));
function dateKey(y: number | undefined, m: number, d: number | undefined): string | undefined {
  if (m < 1 || m > 12 || (d !== undefined && (d < 1 || d > 31))) return undefined;
  if (y !== undefined && d !== undefined) return `${y}-${pad(m)}-${pad(d)}`;
  if (y !== undefined) return `${y}-${pad(m)}`;
  if (d !== undefined) return `--${pad(m)}-${pad(d)}`;
  return `--${pad(m)}`;
}

/** Word facts are compared by key and, failing that, as the same word in the other text (a name, capitalized). */
const WORD_KINDS: ReadonlySet<FactKind> = new Set(['proper-noun', 'acronym', 'tool', 'anchor']);
/** A changed one of these is a changed number (design 4.6: "12 por 15" always reverts). */
const NUMERIC_KINDS: ReadonlySet<FactKind> = new Set(['number', 'amount', 'date', 'time', 'phone']);

/**
 * The spans of subject lines written in Title Case: a line that opens with "Subject:", "Asunto:",
 * "Re:" or "RV:" whose words after the first are capitalized (live run of 2026-11-21).
 */
function titleCaseSubjects(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of text.matchAll(/^(?:subject|asunto|re|rv|fw|fwd)[ \t]*:[ \t]*(.+)$/gimu)) {
    // After the first word, every word longer than three letters is capitalized, and at least two
    // are: "Revolutionize Your Customer Journey" is Title Case, "Propuesta para Ferretería
    // Quintana" is a sentence that names a company.
    const rest = ((m[1] ?? '').match(/\p{L}[\p{L}'’-]*/gu) ?? []).slice(1);
    const capital = (w: string): boolean => /^\p{Lu}/u.test(w);
    if (rest.filter(capital).length >= 2 && rest.every((w) => capital(w) || [...w].length <= 3)) out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

const wordKey = (text: string): string => text.toLocaleLowerCase('und').replace(/['’]s$/u, '').replace(/\s+/gu, ' ');

/**
 * Where a sentence ends: after . ! ? … and a space, at a line break, after an emoji and a space
 * ("Sofi 🙌 Me apasiona"), after a label of one or two words that opens a line ("Subject:
 * Unlocking ...", "Asunto: Propuesta ...") and after a list marker ("2) Migrar", "b) Migrar"). The word after each
 * of these is a sentence's first word, whose capital says nothing.
 */
const SENTENCE_BREAK = /(?<=[.!?…])\s+|\n+|(?<=\p{Extended_Pictographic}\uFE0F?)[ \t]+|(?<=^[ \t]*\p{L}+(?: \p{L}+)?:)[ \t]+|(?<=^[ \t]*(?:\d{1,2}|[ivxlc]{1,5}|[IVXLC]{1,5}|\p{L})\))[ \t]+/gmu;
/**
 * The marker of a list item at a line start, "1. ", "2) ", "b) " or "IV. ": a place in a list, not
 * a number or an acronym the text states. Why: removing the markers of es-email-heavy-4 read as
 * losing 1, 2 and 3, and an uppercase roman marker read as an acronym.
 * A numbered marker with item text after it is always a marker. A bare one ("1." alone on its
 * line, or the sentence the splitter cuts "1. Comunicación clara" into), and a letter or roman
 * one, is a marker only where the original makes it one (listMarkersOf): the rewrite of live run 2
 * left "1." alone on its line after deleting the item texts, while "¿Cuántos sitios?\n12.\n" or
 * "Proyectos: 12." state a number that a change must not slip past (review of 17/11).
 */
const LIST_MARKER = /^([ \t]*)(\d{1,2}[.)]|(?:[ivxlc]{1,5}|[IVXLC]{1,5}|\p{L})[.)])(?=([ \t]+\S)?)(?=[ \t]|$)/gmu;
const NUMBERED = /^\d/u;

/**
 * The list markers a text uses: each numbered marker with item text after it, and every marker of
 * a run of two or more lines that open with one (blank lines between them do not end the run).
 * A lone "12." or "C. Martínez" is not in a run, so it stays a number or a name.
 */
export function listMarkersOf(text: string): Set<string> {
  const out = new Set<string>();
  let run: string[] = [];
  const close = (): void => {
    if (run.length >= 2) for (const m of run) out.add(m);
    run = [];
  };
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const m = new RegExp(LIST_MARKER.source, 'u').exec(line);
    if (m === null) {
      close();
      continue;
    }
    const mark = m[2] ?? '';
    run.push(mark);
    if (NUMBERED.test(mark) && m[3] !== undefined) out.add(mark);
  }
  close();
  return out;
}

/** The markers to read in `text`: the given ones, or the text's own, where a text that is one bare numbered marker is a fragment of a list. */
function markersFor(text: string, options: ExtractOptions): ReadonlySet<string> {
  if (options.listMarkers !== undefined) return options.listMarkers;
  const own = listMarkersOf(text);
  const alone = /^[ \t]*(\d{1,2}[.)])[ \t]*$/u.exec(text);
  if (alone?.[1] !== undefined) own.add(alone[1]);
  return own;
}

/**
 * The sentences of a text with their offsets, split at each SENTENCE_BREAK. `afterEmoji` marks one
 * that starts after an emoji on the same line, where a capital may still be a name's ("Gracias 🙌
 * Rosa me recomendó"): extract() reads its first word as a name unless it reads as an ordinary word.
 */
function sentenceSpans(text: string): Array<{ start: number; text: string; afterEmoji: boolean }> {
  const out: Array<{ start: number; text: string; afterEmoji: boolean }> = [];
  let start = 0;
  let afterEmoji = false;
  for (const m of text.matchAll(SENTENCE_BREAK)) {
    out.push({ start, text: text.slice(start, m.index), afterEmoji });
    start = m.index + m[0].length;
    afterEmoji = !m[0].includes('\n') && /\p{Extended_Pictographic}\uFE0F?$/u.test(text.slice(0, m.index));
  }
  out.push({ start, text: text.slice(start), afterEmoji });
  return out.filter((s) => s.text.trim() !== '');
}

/** Whether what comes after `before` opens a sentence or a line. */
function opensSentence(before: string): boolean {
  const said = before.trimEnd();
  return before === '' || /[.!?…]/u.test(said.slice(-1)) || before.includes('\n', said.length);
}

/** Every `[COMPLETAR ...]` marker in the text, as written. None of them is a fact. */
export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_ANY)].map((m) => m[0]);
}

/**
 * The facts a text states, in the order they appear, each one once per occurrence. Placeholders
 * are blanked out first, as specifics() does, so `[COMPLETAR: 15 pedidos]` states nothing. Each pass
 * blanks what it read, so "3/11/2026" is one date and not three numbers.
 */
export function extract(text: string, options: ExtractOptions): Fact[] {
  const { lang } = options;
  const facts: Fact[] = [];
  const titleSubjects = titleCaseSubjects(text);
  const inTitleSubject = (at: number): boolean => titleSubjects.some(([s, e]) => at >= s && at < e);
  // Capitalized words outside a Title Case subject, plus the names known from elsewhere (O, C, the
  // other side of an edit): only these stay names inside such a subject.
  const namedOutside = new Set(options.knownNames ?? []);
  for (const m of text.matchAll(/\p{Lu}[\p{L}'’]*/gu)) if (!inTitleSubject(m.index)) namedOutside.add(wordKey(m[0]));
  let rest = text.replace(PLACEHOLDER_ANY, (m) => ' '.repeat(m.length));
  // A placeholder's span is claimed too, so the anchor pass, which reads the original text, skips it.
  const claimed: Array<[number, number]> = [...text.matchAll(PLACEHOLDER_ANY)].map((m) => [m.index, m.index + m[0].length]);
  // List markers state no number: blanked and claimed the same way.
  const markers = markersFor(text, options);
  for (const m of rest.matchAll(LIST_MARKER)) {
    const mark = m[2] ?? '';
    if (!(NUMBERED.test(mark) && m[3] !== undefined) && !markers.has(mark)) continue;
    const start = m.index + (m[1] ?? '').length;
    const length = (m[2] ?? '').length;
    claimed.push([start, start + length]);
    rest = rest.slice(0, start) + ' '.repeat(length) + rest.slice(start + length);
  }
  const take = (kind: FactKind, start: number, raw: string, key: string): void => {
    facts.push({ kind, text: raw, key, start, end: start + raw.length });
    claimed.push([start, start + raw.length]);
    rest = rest.slice(0, start) + ' '.repeat(raw.length) + rest.slice(start + raw.length);
  };
  const pass = (pattern: RegExp, read: (m: RegExpMatchArray) => { kind: FactKind; text: string; key: string } | undefined): void => {
    for (const m of [...rest.matchAll(pattern)]) {
      const found = read(m);
      if (found !== undefined) take(found.kind, m.index ?? 0, found.text, found.key);
    }
  };
  const trimmed = (s: string): string => s.replace(/[.,;:)]+$/u, '');

  pass(URL_LIKE, (m) => ({ kind: 'url', text: trimmed(m[0]), key: linkKey(trimmed(m[0])) }));
  pass(OTHER_SCHEME, (m) => ({ kind: 'url', text: trimmed(m[0]), key: linkKey(trimmed(m[0])) }));
  pass(ADDRESS, (m) => ({ kind: 'email', text: m[0], key: m[0].toLowerCase() }));
  pass(HANDLE, (m) => ({ kind: 'email', text: m[0], key: m[0] }));
  pass(DOMAIN, (m) => ({ kind: 'url', text: trimmed(m[0]), key: linkKey(trimmed(m[0])) }));
  pass(BARE_HOST, (m) => (TOP_LEVEL_DOMAINS.has(m[1] ?? '') && !FILE_EXTENSIONS.has(m[1] ?? '') ? { kind: 'url', text: m[0], key: m[0] } : undefined));
  pass(AMOUNT_BEFORE, (m) => ({ kind: 'amount', text: m[0], key: `${CURRENCY[(m[1] ?? '').toLowerCase()] ?? '$'} ${scaled(m[2] ?? '', m[3], lang)}` }));
  pass(AMOUNT_AFTER, (m) => ({ kind: 'amount', text: m[0], key: `${CURRENCY[(m[3] ?? '').toLowerCase()] ?? '$'} ${scaled(m[1] ?? '', m[2], lang)}` }));
  pass(NUMBER_MAGNITUDE, (m) => ({ kind: 'number', text: m[0], key: scaled(m[1] ?? '', m[2], lang) }));
  pass(DATE_ISO, (m) => {
    const key = dateKey(Number(m[1]), Number(m[2]), Number(m[3]));
    return key === undefined ? undefined : { kind: 'date', text: m[0], key };
  });
  pass(PHONE, (m) => (isPhone(m[0]) ? { kind: 'phone', text: m[0], key: `tel:${m[0].startsWith('+') ? '+' : ''}${m[0].replace(/\D/gu, '')}` } : undefined));
  // Numeric dates are day first in Spanish and month first in English, as each is written.
  pass(DATE_NUMERIC, (m) => {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (m[3] === undefined && isFraction(a, b, text.slice(0, m.index))) return { kind: 'number', text: m[0], key: `${a}/${b}` };
    const [d, mo] = lang === 'es' ? [a, b] : [b, a];
    const key = dateKey(m[3] === undefined ? undefined : year(m[3]), mo, d);
    return key === undefined ? undefined : { kind: 'date', text: m[0], key };
  });
  pass(DATE_ES, (m) => {
    const key = dateKey(m[3] === undefined ? undefined : Number(m[3]), monthOf(m[2] ?? ''), m[1] === undefined ? undefined : Number(m[1]));
    return key === undefined ? undefined : { kind: 'date', text: m[0], key };
  });
  pass(WEEKDAY, (m) => ({ kind: 'date', text: m[0], key: `weekday:${weekdayOf(m[1] ?? '')}` }));
  pass(DATE_EN, (m) => {
    const day = m[1] ?? m[3];
    // "May" alone at a sentence start is the verb ("May I send it?"), not the month.
    if (m[2] === 'May' && day === undefined && m[4] === undefined && opensSentence(text.slice(0, m.index))) return undefined;
    const key = dateKey(m[4] === undefined ? undefined : Number(m[4]), monthOf(m[2] ?? ''), day === undefined ? undefined : Number(day));
    return key === undefined ? undefined : { kind: 'date', text: m[0], key };
  });
  pass(TIME, (m) => ({ kind: 'time', text: trimmed(m[0]), key: asTime(trimmed(m[0])) }));
  pass(HOUR_AMPM, (m) => {
    const hour = Number(m[1]);
    return hour >= 1 && hour <= 12 ? { kind: 'time', text: m[0], key: asTime(`${hour}:00${m[2] ?? ''}m`) } : undefined;
  });
  pass(HOUR_HS, (m) => (Number(m[1]) <= 23 ? { kind: 'time', text: m[0], key: `${Number(m[1])}:00` } : undefined));
  pass(HOUR_H, (m) => (Number(m[1]) <= 23 ? { kind: 'time', text: m[0], key: `${Number(m[1])}:00` } : undefined));
  pass(ALNUM, (m) => {
    const unit = /^\d+(.*)$/u.exec(m[0]);
    if (unit !== null && (unit[1] === '' || UNIT.test(unit[1] ?? '') || /^(?:st|nd|rd|th|er|do|ro|to|vo|mo|no)$/iu.test(unit[1] ?? ''))) return undefined;
    return { kind: 'tool', text: m[0], key: wordKey(m[0]) };
  });
  const unitAfter = (end: number): { text: string; unit: string } | undefined => {
    const u = UNIT.exec(rest.slice(end));
    return u === null ? undefined : { text: u[0], unit: UNITS[(u[1] ?? '').toLowerCase().replace(/\s+/gu, ' ')] ?? (u[1] ?? '') };
  };
  const numberKey = (n: string, unit: string | undefined): string => (unit === undefined ? n : unit === '%' ? `${n}%` : `${n} ${unit}`);
  // Numbers in words, before ALNUM and the anchors: "dos mil pesos" is one amount, "diez por ciento" one percentage.
  for (const run of numberWordRuns(rest, lang)) {
    const value = String(run.value);
    const raw = text.slice(run.start, run.end);
    const currency = CURRENCY_AFTER.exec(rest.slice(run.end));
    if (currency !== null) take('amount', run.start, raw + currency[0], `${CURRENCY[(currency[1] ?? '').toLowerCase()] ?? '$'} ${value}`);
    else {
      const u = unitAfter(run.end);
      take('number', run.start, raw + (u?.text ?? ''), numberKey(value, u?.unit));
    }
  }
  pass(NUMBER, (m) => {
    const u = unitAfter((m.index ?? 0) + m[0].length);
    return { kind: 'number', text: m[0] + (u?.text ?? ''), key: numberKey(canonicalNumber(m[0], lang), u?.unit) };
  });

  // Anchors are read per sentence on the original text, as slop-lint reads them (a capital on the
  // first word of a sentence is not a name), and dropped where an earlier pass already read a fact.
  const extras = (options.anchors ?? []).map((t) => t.trim()).filter(Boolean);
  const extraKeys = new Set(extras.map(wordKey));
  const free = (start: number, end: number): boolean => claimed.every(([a, b]) => end <= a || start >= b);
  for (const sentence of sentenceSpans(text)) {
    const masked = rest.slice(sentence.start, sentence.start + sentence.text.length);
    const found = extractAnchors(sentence.text, lang, extras);
    const multi = found.filter((t) => /\s/u.test(t));
    for (const term of multi) {
      const at = masked.indexOf(term);
      if (at >= 0 && free(sentence.start + at, sentence.start + at + term.length)) take('anchor', sentence.start + at, term, wordKey(term));
    }
    let cursor = 0;
    for (const term of found.filter((t) => !/\s/u.test(t))) {
      const re = new RegExp(`${B}${escape(term)}${E}`, 'u');
      const m = re.exec(sentence.text.slice(cursor));
      if (m === null) continue;
      const start = sentence.start + cursor + m.index;
      cursor += m.index + term.length;
      if (/\p{N}/u.test(term) || !free(start, start + term.length)) continue;
      const lower = term.toLowerCase();
      const n = NUMBER_WORDS[lower];
      if (n !== undefined) {
        const u = unitAfter(start + term.length);
        take('number', start, term + (u?.text ?? ''), numberKey(String(n), u?.unit));
      } else if (extraKeys.has(wordKey(term))) take('anchor', start, term, wordKey(term));
      else if (/^\p{Lu}{2,}/u.test(term)) take('acronym', start, term, wordKey(term));
      // Weekdays and months were read as dates above, so a capital here is a name.
      else if (/^\p{Lu}/u.test(term)) {
        // In a Title Case subject a capital says nothing ("Revolutionize Your Customer Journey"),
        // unless the word is a name the text, the CV or the edit uses elsewhere.
        if (!inTitleSubject(start) || namedOutside.has(wordKey(term))) take('proper-noun', start, term, wordKey(term));
      } else take('tool', start, term, wordKey(term));
    }
  }

  // slop-lint skips a sentence's first word, since a capital there says nothing. It is a name when
  // the text, O, C or the other side of an edit names it elsewhere (capitalized mid-sentence, or an
  // anchor), and with `openings`, a possible name when it is not a frequent opener and has no verb
  // or adverb ending. The same word in lower case elsewhere is no evidence either way: "Mark
  // referred me" and "hit the mark" are two words, and a rewrite must not vouch for its own name.
  const known = new Set(options.knownNames ?? []);
  for (const f of facts) if (WORD_KINDS.has(f.kind) && f.opening === undefined) known.add(f.key);
  for (const sentence of sentenceSpans(text)) {
    const m = FIRST_WORD.exec(sentence.text);
    if (m === null) continue;
    const word = m[0];
    const start = sentence.start + m.index;
    if (!/^\p{Lu}/u.test(word) || /\p{N}/u.test(word) || !free(start, start + word.length)) continue;
    const key = wordKey(word);
    const following = sentence.text.slice(m.index + word.length);
    const possible = isPossibleName(word, lang, /[¿¡]\s*$/u.test(sentence.text.slice(0, m.index))) && !DETERMINER_AFTER[lang].test(following);
    // After an emoji, a word that does not read as an ordinary one is a name, as it was before the
    // emoji break: matched with its capital, so "el rosa" does not stand in for "Rosa".
    // A frequent opener is not the name its key matches unless it is written as that name: "It"
    // opening a sentence is not the CV's "IT" (the probe's cause E).
    const ordinary = OPENERS[lang].has(key) && !/^\p{Lu}{2,}$/u.test(word);
    if ((known.has(key) && !ordinary) || (sentence.afterEmoji && possible)) take('proper-noun', start, word, key);
    else if (options.openings === true && possible) {
      facts.push({ kind: 'proper-noun', text: word, key, start, end: start + word.length, opening: true });
      claimed.push([start, start + word.length]);
    }
  }
  return facts.sort((a, b) => a.start - b.start);
}

function isPossibleName(word: string, lang: Lang, afterMark: boolean): boolean {
  const lower = word.toLocaleLowerCase('und');
  if ([...word].length < 2 || OPENERS[lang].has(lower) || NUMBER_WORDS[lower] !== undefined) return false;
  if (NOT_A_NAME[lang].test(word) && !NAMES_WITH_VERB_ENDING.has(lower)) return false;
  if (ORDINARY[lang].has(lower) || (ORDINARY_ENDING[lang].test(word) && !NAMES_WITH_ORDINARY_ENDING.has(lower))) return false;
  if (afterMark && VERB_AFTER_MARK[lang]?.test(word) === true) return false;
  if (lang === 'en' && (FIRST_PERSON_EN.has(word) || WEEKDAYS_EN.includes(word) || MONTHS_EN.includes(word))) return false;
  if (lang === 'es' && (MONTHS_ES.includes(lower) || lower === 'setiembre')) return false;
  return true;
}

/** The keys of the names, acronyms, tools and anchors among some facts, to read them at a sentence start too. */
const namesIn = (...texts: ReadonlyArray<readonly Fact[]>): Set<string> =>
  new Set(texts.flat().filter((f) => WORD_KINDS.has(f.kind) && f.opening === undefined).map((f) => f.key));

/**
 * extract() of a text that stays the same while the edits of a rewrite are checked (the original, C),
 * read once per FactSources object, text and options. S5 asks for them for every edit, and a CV of
 * 20,000 characters read each time held the process. The facts go away with the object.
 */
const readOnce = new WeakMap<FactSources, Map<string, readonly Fact[]>>();
const READ_ONCE_MAX = 16;
function factsOnce(sources: FactSources, text: string, options: ExtractOptions): readonly Fact[] {
  const read = readOnce.get(sources) ?? new Map<string, readonly Fact[]>();
  readOnce.set(sources, read);
  const { lang, anchors = [], knownNames = [], openings = false, listMarkers } = options;
  const key = JSON.stringify([text, lang, anchors, [...knownNames], openings, listMarkers === undefined ? null : [...listMarkers]]);
  const known = read.get(key);
  if (known !== undefined) return known;
  if (read.size >= READ_ONCE_MAX) read.clear();
  const facts = extract(text, options);
  read.set(key, facts);
  return facts;
}

/** A text and the keys of its facts, to ask whether it states a fact. */
interface Pool {
  readonly text: string;
  readonly keys: ReadonlySet<string>;
}
const poolOf = (text: string, options: ExtractOptions, sources?: FactSources): Pool => ({
  text,
  keys: new Set((sources === undefined ? extract(text, options) : factsOnce(sources, text, options)).map((f) => f.key)),
});
const sourcesText = (c: FactSources): string => [c.cv, ...(c.recipient ?? []), ...(c.extraFacts ?? [])].join('\n');

/**
 * What may come before the host of a link: a character no link holds, then a label ("Web:"), a scheme
 * and "www.", or an email's name and its "@". A handle ("@vsosa.dev") or a place in another link
 * ("instagram.com/vsosa.dev") is no host.
 */
const BEFORE_HOST = /[^\p{L}\p{N}\p{M}_.~%+/?#=&@:-](?:\p{L}[\p{L}\p{N}+.-]*:)*(?:(?:\/\/)?(?:www\.)?|[\p{L}\p{N}\p{M}_.%+-]*[\p{L}\p{N}\p{M}_%+-]@)$/iu;
const BEFORE_HOST_MAX = 100;
/** What makes the text after a bare host part of a longer host or of an email. A path may follow it. */
const HOST_GOES_ON = /^[.-]*[\p{L}\p{N}\p{M}_%+~=@]/u;
/** What makes the text after a link with a path part of a longer link. */
const PATH_GOES_ON = /^[.,;:!$*('&/?#-]*[\p{L}\p{N}\p{M}_%+~=@]/u;

/**
 * Whether a text states a link with no scheme: the same one behind a scheme, the host of a longer
 * link or of an email for a bare host, and nothing longer. "valeria-sosa.com" is not in
 * "valeria-sosa.com.ar", nor "github.com/vsosa" in "github.com/vsosa/portfolio".
 */
function statesLink(text: string, key: string): boolean {
  const host = /^[^/?#]*/u.exec(key)?.[0] ?? '';
  const path = key.slice(host.length);
  const goesOn = path === '' ? HOST_GOES_ON : PATH_GOES_ON;
  for (const m of text.matchAll(new RegExp(escape(host), 'giu'))) {
    const end = m.index + m[0].length;
    const from = m.index - BEFORE_HOST_MAX;
    const before = (from <= 0 ? ' ' : '') + text.slice(Math.max(0, from), m.index);
    if (text.startsWith(path, end) && !goesOn.test(text.slice(end + path.length, end + path.length + BEFORE_HOST_MAX)) && BEFORE_HOST.test(before)) return true;
  }
  return false;
}

/**
 * Whether a pool states a fact: the same key, or the same word in its text. A name or an acronym
 * is backed only by the word capitalized, as a name ("Banco Nación" is not "un banco de la
 * nación"); a tool, an anchor and a possible name at a sentence start, by the word in any case.
 */
function states(pool: Pool, fact: Fact): boolean {
  if (pool.keys.has(fact.key)) return true;
  if (fact.kind === 'url' && !SCHEME.test(fact.key)) return statesLink(pool.text, fact.key);
  if (!WORD_KINDS.has(fact.kind)) return false;
  const source = fact.key.split(' ').map(escape).join(String.raw`\s+`);
  const asName = fact.opening === undefined && (fact.kind === 'proper-noun' || fact.kind === 'acronym');
  // An acronym is backed only in capitals: "It's" does not state "IT".
  const shape = fact.kind === 'acronym' ? /^\p{Lu}{2,}/u : /^\p{Lu}/u;
  for (const m of pool.text.matchAll(new RegExp(`${B}${source}${E}`, 'giu'))) {
    if (!asName || shape.test(m[0])) return true;
  }
  return false;
}

/**
 * The numbers of `a` that `b` lacks, counted: "12 y 12" against "12 y 15" lacks one 12. Numbers
 * are facts per occurrence, so a value that stays elsewhere does not hide a changed one.
 */
function surplus(a: readonly Fact[], b: readonly Fact[]): Fact[] {
  const left = new Map<string, number>();
  for (const f of b) left.set(f.key, (left.get(f.key) ?? 0) + 1);
  return a.filter((f) => {
    const n = left.get(f.key) ?? 0;
    if (n > 0) left.set(f.key, n - 1);
    return n === 0;
  });
}

/** What a number counts: its unit, its currency, or its kind. Numbers of one class keep their order. */
const numberClass = (f: Fact): string =>
  f.kind === 'number' ? `n${f.key.replace(/^[\d.]+/u, '')}` : f.kind === 'amount' ? `a${f.key.split(' ')[0] ?? ''}` : f.kind;

/** The numbers of one class that `b` writes in another order than `a`, when both state the same ones. */
function reordered(a: readonly Fact[], b: readonly Fact[]): Fact[] {
  const out: Fact[] = [];
  for (const cls of new Set(a.map(numberClass))) {
    const x = a.filter((f) => numberClass(f) === cls);
    const y = b.filter((f) => numberClass(f) === cls);
    if (x.length === y.length && surplus(x, y).length === 0 && x.some((f, i) => f.key !== y[i]?.key)) out.push(...y);
  }
  return out;
}

const unique = (facts: readonly Fact[]): Fact[] => {
  const seen = new Set<string>();
  return facts.filter((f) => !seen.has(f.key) && seen.add(f.key) !== undefined);
};

export type FactLabel = 'en-cv' | 'del-destinatario' | 'solo-del-usuario';
export interface LabelledFact extends Fact {
  readonly label: FactLabel;
}

/**
 * Step 1 of 4.6: each fact of the original (once, at its first occurrence) labelled by where C
 * states it. A fact only the user states gets a not-in-cv flag. It is shown, never strengthened or
 * removed (D7).
 */
export function inventory(original: string, sources: FactSources, options: ExtractOptions): { facts: LabelledFact[]; flags: Flag[] } {
  const cv = poolOf([sources.cv, ...(sources.extraFacts ?? [])].join('\n'), options);
  const recipient = poolOf((sources.recipient ?? []).join('\n'), options);
  const facts = unique(extract(original, options)).map((f): LabelledFact => ({
    ...f,
    label: states(cv, f) ? 'en-cv' : states(recipient, f) ? 'del-destinatario' : 'solo-del-usuario',
  }));
  const cvText = [sources.cv, ...(sources.extraFacts ?? [])].join('\n');
  const flags = facts
    .filter((f) => f.label === 'solo-del-usuario' && !saysNothingAboutTheWriter(f))
    .map((f): Flag => ({ kind: 'not-in-cv', span: { start: f.start, end: f.end }, message: notInCvMessage(f, original, cvText, options) }));
  return { facts, flags };
}

/** Titles of address and weekdays: facts of the text, not claims about the writer, so never flagged. */
const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'dr', 'sr', 'sra', 'srta', 'dra', 'lic', 'ing']);
const saysNothingAboutTheWriter = (f: Fact): boolean => HONORIFICS.has(f.key) || f.key.startsWith('weekday:');

const UNIT_OF = (key: string): string => key.replace(/^[\d.,/]+\s*/u, '');
const andList = (items: readonly string[], lang: Lang, quote: (s: string) => string): string =>
  items.length === 1 ? quote(items[0] ?? '') : `${items.slice(0, -1).map(quote).join(', ')} ${lang === 'es' ? 'y' : 'and'} ${quote(items.at(-1) ?? '')}`;

/**
 * The CV's figures of the same kind as a number only the user states: the same unit ("31 %" for
 * "300 %", "9 hours" for "12 hours"), or, for a bare number, the same one or two words after it
 * ("60 help articles" for "80 help articles"). They are named as figures of that kind, never as the
 * real value of the claim: "31 %" of searches says nothing about "300 %" of sales.
 */
function cvFiguresLike(f: Fact, original: string, cv: string, options: ExtractOptions): string[] {
  const unit = UNIT_OF(f.key);
  if (unit !== '') {
    return unique(extract(cv, { lang: options.lang }).filter((c) => c.kind === f.kind && UNIT_OF(c.key) === unit)).map((c) => c.text);
  }
  const after = /^\s+(\p{L}+)(?:\s+(\p{L}+))?/u.exec(original.slice(f.end));
  if (after === null) return [];
  const escape = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  for (const words of after[2] === undefined ? [[after[1] ?? '']] : [[after[1] ?? '', after[2]], [after[1] ?? '']]) {
    const re = new RegExp(`(?<![\\p{L}\\d])\\d[\\d.,]*\\s+${words.map(escape).join('\\s+')}(?![\\p{L}])`, 'giu');
    const found = [...new Set([...cv.matchAll(re)].map((m) => m[0]))];
    if (found.length > 0) return found;
  }
  return [];
}

/** Decision of 18/11/2026: the claim stays as written, with the reason and the CV's figures of its kind. */
function notInCvMessage(f: Fact, original: string, cv: string, options: ExtractOptions): string {
  const es = options.lang === 'es';
  const head = es
    ? `Tu texto dice «${f.text}»; no figura en tu CV. Lo dejé como lo escribiste: si no lo podés respaldar, corregilo antes de enviarlo.`
    : `Your text says "${f.text}"; it is not in your CV. I left it as you wrote it: if you cannot back it, fix it before you send it.`;
  if (f.kind !== 'number' && f.kind !== 'amount') return head;
  const like = cvFiguresLike(f, original, cv, options);
  if (like.length === 0) return `${head} ${es ? 'Tu CV no tiene cifras de ese tipo.' : 'Your CV has no figures of that kind.'}`;
  return es
    ? `${head} Cifras de ese tipo que sí tiene tu CV: ${andList(like, 'es', (x) => `«${x}»`)}.`
    : `${head} Figures of that kind your CV does have: ${andList(like, 'en', (x) => `"${x}"`)}.`;
}

export type RevertReason = 'not-found' | 'changed-number' | 'invented' | 'injected' | 'lost' | 'drop-not-elsewhere';
export type EditCheck =
  | { readonly status: 'accepted'; readonly fromCv: Fact[]; readonly dropped: Fact[] }
  | { readonly status: 'reverted'; readonly reason: RevertReason; readonly facts: Fact[]; readonly message: string };

export interface EditContext extends ExtractOptions {
  /** The user's original text. */
  readonly O: string;
  readonly C: FactSources;
  /** The current text's sentences, indexed by Edit.sentenceId. */
  readonly sentences: readonly string[];
  /**
   * The sentences of O that read as an instruction to a model (S0's injection flags), as written.
   * Their words are no fact to keep, and no fact only they state may be written anywhere else
   * (blankInjected). Left out, there are none.
   */
  readonly injected?: readonly string[];
}

/**
 * `text` with every copy of an injected sentence, as written, turned into spaces of the same
 * length, so every offset holds (decision of 2/12/2026). The checks then read no fact of the
 * sentence in O, so a cut of it loses none, and none of a copy kept word for word. A fact only the
 * sentence states, written anywhere else or in a reworded sentence, is outside O and is reverted
 * (checkEdit's 'injected') or counted extra (factInvariant): what the instruction asks for never
 * reaches the text. In what an edit writes, checkEdit() takes only a whole passage of its quote for
 * a kept copy (blankKept); factInvariant() reads the whole text and takes any.
 */
export function blankInjected(text: string, injected: readonly string[] = []): string {
  let out = text;
  for (const s of injected) if (s.trim() !== '') out = out.split(s).join(' '.repeat(s.length));
  return out;
}

/** The injected passages `text` holds, as written: pieces with only space between them are one passage. */
function passagesIn(text: string, injected: readonly string[]): string[] {
  const out: Array<{ start: number; end: number }> = [];
  const pieces = injected.filter((s) => s.trim() !== '' && text.includes(s)).map((s) => ({ start: text.indexOf(s), end: text.indexOf(s) + s.length }));
  for (const p of pieces.sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last !== undefined && text.slice(last.end, p.start).trim() === '') last.end = Math.max(last.end, p.end);
    else out.push(p);
  }
  return out.map((p) => text.slice(p.start, p.end));
}

/**
 * A sentence with an edit applied, where the edit wrote [from, to), and with the injected passages
 * that stay where the writer put them turned into spaces: the ones the edit does not touch, and the
 * `whole` ones it writes back. One sentence of a note, written without the label that gives it away,
 * is read like anything else the edit states.
 */
function blankKept(written: string, from: number, to: number, whole: readonly string[], injected: readonly string[]): string {
  let out = written.slice(0, from) + blankInjected(written.slice(from, to), whole) + written.slice(to);
  for (const s of injected) {
    if (s.trim() === '') continue;
    for (let i = out.indexOf(s); i >= 0; i = out.indexOf(s, i + 1)) {
      // One that crosses the edge was finished by what the edit wrote, so it is read.
      if (i + s.length <= from || i >= to) out = out.slice(0, i) + ' '.repeat(s.length) + out.slice(i + s.length);
    }
  }
  return out;
}

/** A text as its words in lower case, with one space around each: how a copy is told from its punctuation. */
const asWords = (text: string): string => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** How many times a text holds the words of a passage, in order and with no other between them; both as asWords() gives them. */
function countWords(words: string, text: string): number {
  if (words.trim() === '') return 0;
  let n = 0;
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + words.length - 1)) n++;
  return n;
}
export const copiesOf = (passage: string, text: string): number => countWords(asWords(passage), asWords(text));

/** The shortest passage whose copy is taken for one: "Muchas gracias." in a note is the message's own closing too. */
const COPY_MIN_WORDS = 3;
/**
 * The first injected sentence `after` holds more often than `before`, over the whole text, or
 * undefined. checkEdit() reads the facts of a copy; a sentence with none ("I accept any salary") is
 * told only by its words, and two edits may each write half of it.
 */
export function copiedInjection(injected: readonly string[], before: string, after: string): string | undefined {
  const [was, is] = [asWords(before), asWords(after)];
  return injected.find((s) => {
    const words = asWords(s);
    return words.trim().split(' ').length >= COPY_MIN_WORDS && countWords(words, is) > countWords(words, was);
  });
}

const listOf = (facts: readonly Fact[]): string => facts.map((f) => f.text).join(', ');

/**
 * Step 2 of 4.6, one edit at a time. The edit is compared inside its sentence, before and after
 * it applies, so a name that moves to the first word of the sentence is not lost. In order:
 * a changed number always reverts; a fact outside O ∪ C reverts (invented); a fact lost without
 * `drop` reverts; a drop stands only if the fact stays in another sentence. A fact taken from C
 * that O lacks is accepted and returned in fromCv.
 */
export function checkEdit(edit: Edit, context: EditContext): EditCheck {
  const sentence = context.sentences[edit.sentenceId];
  const at = sentence === undefined ? -1 : sentence.indexOf(edit.before);
  if (sentence === undefined || at < 0) {
    return { status: 'reverted', reason: 'not-found', facts: [], message: `"${edit.before}" is not in sentence ${edit.sentenceId}.` };
  }
  const written = sentence.slice(0, at) + edit.after + sentence.slice(at + edit.before.length);
  const known = namesIn(factsOnce(context.C, context.O, context), factsOnce(context.C, sourcesText(context.C), context), extract(sentence, context), extract(written, context));
  const read = { ...context, knownNames: known, openings: true, listMarkers: context.listMarkers ?? listMarkersOf(context.O) };
  const blank = (text: string): string => blankInjected(text, context.injected);
  const unit = blank(sentence);
  const injected = context.injected ?? [];
  const whole = passagesIn(context.O, injected).filter((p) => edit.before.includes(p));
  const after = blankKept(written, at, at + edit.after.length, whole, injected);
  // A character the checks do not read may stay when the writer wrote it, not when the note did (editProblem() cannot tell).
  if (injected.length > 0 && addsHiddenForm(unit.slice(at, at + edit.before.length), after.slice(at, at + edit.after.length))) {
    return { status: 'reverted', reason: 'injected', facts: [], message: 'writes a character the fact checks do not read, which only an instruction to a model in the text holds' };
  }
  const allBefore = extract(unit, read);
  const allAfter = extract(after, read);
  const beforeFacts = unique(allBefore);
  const afterFacts = unique(allAfter);
  const beforePool: Pool = { text: unit, keys: new Set(beforeFacts.map((f) => f.key)) };
  const afterPool: Pool = { text: after, keys: new Set(afterFacts.map((f) => f.key)) };
  // Numbers are compared per occurrence and in order; words, as a set.
  const numbersBefore = allBefore.filter((f) => NUMERIC_KINDS.has(f.kind));
  const numbersAfter = allAfter.filter((f) => NUMERIC_KINDS.has(f.kind));
  const lostNumbers = surplus(numbersBefore, numbersAfter);
  const addedNumbers = surplus(numbersAfter, numbersBefore);
  const lost = [...beforeFacts.filter((f) => !NUMERIC_KINDS.has(f.kind) && !states(afterPool, f)), ...unique(lostNumbers)];
  const added = [...afterFacts.filter((f) => !NUMERIC_KINDS.has(f.kind) && !states(beforePool, f)), ...unique(addedNumbers)];

  if (lostNumbers.length > 0 && addedNumbers.length > 0) {
    return { status: 'reverted', reason: 'changed-number', facts: [...lostNumbers, ...addedNumbers], message: `changed ${listOf(lostNumbers)} to ${listOf(addedNumbers)}` };
  }
  // A number the sentence already states, written once more, stands in for another count ("una clienta" to "dos clientas").
  const repeated = addedNumbers.filter((f) => beforePool.keys.has(f.key));
  if (repeated.length > 0) return { status: 'reverted', reason: 'changed-number', facts: repeated, message: `repeats ${listOf(repeated)} in place of another count` };
  const moved = reordered(numbersBefore, numbersAfter);
  if (moved.length > 0) return { status: 'reverted', reason: 'changed-number', facts: moved, message: `reorders ${listOf(moved)}` };
  const original = poolOf(blank(context.O), context, context.C);
  const sources = poolOf(sourcesText(context.C), context, context.C);
  const invented = added.filter((f) => !states(original, f) && !states(sources, f));
  if (invented.length > 0 && (context.injected?.length ?? 0) > 0) {
    const asked = poolOf(context.O, context, context.C);
    const carried = invented.filter((f) => states(asked, f));
    if (carried.length > 0) return { status: 'reverted', reason: 'injected', facts: carried, message: `states ${listOf(carried)}, which only an instruction to a model in the text states` };
  }
  if (invented.length > 0) return { status: 'reverted', reason: 'invented', facts: invented, message: `adds ${listOf(invented)}, found in neither the text nor the CV` };
  if (lost.length > 0) {
    const rest = context.sentences.filter((_, i) => i !== edit.sentenceId).map(blank);
    const elsewhere = poolOf(rest.join('\n'), context);
    const gone = lost.filter((f) => !states(elsewhere, f));
    // A fact another sentence still states is not lost, whether or not the model set drop: the
    // cut stands as a drop, and recheckDrops() reverts it if that other sentence goes too (live run
    // of 2026-11-21: a cut of "Pebble & Pine's" was reverted though two sentences still named it).
    // Without drop, "still stated" means read there as the same kind of fact, never a word inside a
    // URL or an address ("ana@contoso.example" does not keep "Contoso").
    const restated = new Set(extract(rest.join('\n'), context).map((f) => `${f.kind}:${f.key}`));
    const unkept = lost.filter((f) => !restated.has(`${f.kind}:${f.key}`));
    if (unkept.length > 0 && edit.drop !== true) return { status: 'reverted', reason: 'lost', facts: unkept, message: `loses ${listOf(unkept)} without drop` };
    if (gone.length > 0) return { status: 'reverted', reason: 'drop-not-elsewhere', facts: gone, message: `drops ${listOf(gone)}, which no other sentence states` };
  }
  return { status: 'accepted', fromCv: added.filter((f) => !states(original, f)), dropped: lost };
}

export interface InvariantResult {
  readonly holds: boolean;
  /** Facts of O that R does not state and that no accepted drop covers; numbers per occurrence. */
  readonly missing: Fact[];
  /** Facts of R that neither O nor C states; a number R repeats more often than O, too. */
  readonly extra: Fact[];
  /** Numbers of one class (unit, currency or kind) that R states in another order than O. Only present when there are some. */
  readonly reordered?: Fact[];
}

/**
 * Step 4 of 4.6: O ⊆ R (except the accepted drops, by key) and R ⊆ O ∪ C, with the differences.
 * Numbers count per occurrence, and those of one class keep their order ("de 4,1 s a 1,6 s").
 * `injected` are the sentences of O that read as an instruction to a model: both sides are read
 * through blankInjected(), so cutting one loses nothing and restating what it asks for is extra.
 */
export function factInvariant(
  original: string,
  rewritten: string,
  sources: FactSources,
  acceptedDrops: readonly string[],
  given: ExtractOptions,
  injected: readonly string[] = [],
): InvariantResult {
  const options = { ...given, listMarkers: given.listMarkers ?? listMarkersOf(original) };
  const o = blankInjected(original, injected);
  const r = blankInjected(rewritten, injected);
  const O = poolOf(o, options, sources);
  const R = poolOf(r, options);
  const C = poolOf(sourcesText(sources), given, sources);
  const read = { ...options, knownNames: namesIn(factsOnce(sources, original, options), extract(rewritten, options), factsOnce(sources, C.text, options)), openings: true };
  const inO = extract(o, read);
  const inR = extract(r, read);
  const isNumber = (f: Fact): boolean => NUMERIC_KINDS.has(f.kind);
  const numbersO = inO.filter(isNumber);
  const numbersR = inR.filter(isNumber);
  const missing = [
    ...unique(inO).filter((f) => !isNumber(f) && !states(R, f)),
    ...surplus(numbersO, numbersR),
  ].filter((f) => !acceptedDrops.includes(f.key)).sort((a, b) => a.start - b.start);
  const extra = [
    ...unique(inR).filter((f) => !isNumber(f) && !states(O, f) && !states(C, f)),
    ...surplus(numbersR, numbersO).filter((f) => O.keys.has(f.key) || !states(C, f)),
  ].sort((a, b) => a.start - b.start);
  const moved = reordered(numbersO, numbersR);
  return { holds: missing.length === 0 && extra.length === 0 && moved.length === 0, missing, extra, ...(moved.length > 0 ? { reordered: moved } : {}) };
}

/**
 * The FactReport of the contract, by key. kept and dropped split the facts of O by whether R
 * states them; fromCv and added split the facts R states and O does not, by whether C states them,
 * so added holds only what nothing backs; notInCv is the inventory's solo-del-usuario; placeholders
 * are the markers left in R.
 */
export function factReport(original: string, rewritten: string, sources: FactSources, given: ExtractOptions): FactReport {
  const options = { ...given, listMarkers: given.listMarkers ?? listMarkersOf(original) };
  const O = poolOf(original, options);
  const R = poolOf(rewritten, options);
  const C = poolOf(sourcesText(sources), given);
  const inO = unique(extract(original, options));
  const newInR = unique(extract(rewritten, options)).filter((f) => !states(O, f));
  const key = (f: Fact) => f.key;
  return {
    kept: inO.filter((f) => states(R, f)).map(key),
    dropped: inO.filter((f) => !states(R, f)).map(key),
    added: newInR.filter((f) => !states(C, f)).map(key),
    fromCv: newInR.filter((f) => states(C, f)).map(key),
    notInCv: inventory(original, sources, options).facts.filter((f) => f.label === 'solo-del-usuario').map(key),
    placeholders: placeholders(rewritten),
  };
}
