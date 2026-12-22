// validateRefs() refuses what the README says it refuses, and principlesFor() and channelFor() give
// a text only what is meant for it. The caps are literal numbers here, so raising a constant in src/
// does not move the expectation with it. All data is fictional.
import { describe, expect, it } from 'vitest';
import { Channel, Principle, Source, channelFor, principlesFor, validateRefs, type RefsData } from '../src/index.ts';

const empty: RefsData = { sources: [], principles: {}, excerpts: {}, examples: {} };

const work = {
  id: 'plain-work',
  kind: 'literary',
  author: 'An invented author',
  work: 'An invented book',
  published: 1900,
  authorDied: 1920,
  lang: 'en',
  originalLang: 'en',
  nationality: ['us'],
  status: { ar: 'public-domain', us: 'public-domain', eu: 'public-domain', es: 'public-domain' },
  licence: 'public domain',
  url: 'https://www.gutenberg.org/ebooks/1',
  verified: '2026-11-15',
  evidence: 'REPORTADO',
  use: 'excerpts',
};
const excerpt = {
  id: 'plain-excerpt',
  source: 'plain-work',
  lang: 'en',
  text: 'He wrote short sentences. They worked.',
  teaches: 'brevity',
  avoid: 'the period spelling',
  url: 'https://www.gutenberg.org/cache/epub/1/pg1.txt',
  fetched: '2026-11-16',
};
const principle = {
  id: 'plain-principle',
  lang: 'en',
  genres: ['email'],
  registers: ['neutral'],
  text: 'Cut the words the sentence does not need.',
  check: 'No sentence loses a fact when a word is removed.',
  sources: ['plain-work'],
};
const example = { id: 'plain-example', genre: 'email', lang: 'en', register: 'neutral', before: 'a', after: 'b', notes: 'c', fictional: true };
const channel = {
  id: 'plain-channel',
  genre: 'email',
  lang: 'en',
  register: 'neutral',
  persona: 'You write as a professional talking to a peer.',
  reader: 'A busy person reads it on a phone.',
  shape: { words: { min: 60, max: 160 }, paragraphs: { max: 4, maxSentences: 3 }, opening: 'Say why you write.', closing: 'End on one easy next step.' },
  canonical: 'I saw the opening. I have done that job before.',
  fictional: true,
};

const paths = (data: RefsData): string[] => validateRefs(data).map((p) => `${p.file} ${p.path}`);
const excerptOf = (text: string): RefsData => ({ ...empty, sources: [work], excerpts: { 'excerpts/en.json': [{ ...excerpt, text }] } });

describe('a misspelt field is refused, never dropped in silence', () => {
  it('while the same entries, spelt right, have no problem', () => {
    const files = { principles: { 'principles/en.json': [principle] }, excerpts: { 'excerpts/en.json': [excerpt] }, examples: { 'examples/en.json': [example] }, channels: { 'channels/en.json': [channel] } };
    expect(paths({ sources: [work], ...files })).toEqual([]);
  });

  it('on a source, where a lost scope would let a casual lesson into a formal prompt', () => {
    const typo = { ...work, scop: { genres: ['whatsapp'], registers: ['casual'] } };
    expect(paths({ ...empty, sources: [typo] })).toEqual(['sources.json 0']);
  });

  it('on a principle, an excerpt, an example and a channel guide', () => {
    expect(paths({ ...empty, sources: [work], principles: { 'principles/en.json': [{ ...principle, varity: 'rioplatense' }] } })).toEqual(['principles/en.json 0']);
    expect(paths({ ...empty, sources: [work], excerpts: { 'excerpts/en.json': [{ ...excerpt, teach: 'x' }] } })).toEqual(['excerpts/en.json 0']);
    expect(paths({ ...empty, examples: { 'examples/en.json': [{ ...example, previous_message: 'x' }] } })).toEqual(['examples/en.json 0']);
    expect(paths({ ...empty, channels: { 'channels/en.json': [{ ...channel, varity: 'neutral' }] } })).toEqual(['channels/en.json 0']);
  });
});

describe('the excerpt caps and the year, at the number the README states and one past it', () => {
  const words = (n: number, joiner: string) => `${Array.from({ length: n }, () => 'word').join(joiner)}.`;

  it('takes 45 words and refuses 46, however they are separated', () => {
    for (const joiner of [' ', '\n', '\t']) {
      expect(paths(excerptOf(words(45, joiner))), JSON.stringify(joiner)).toEqual([]);
      expect(paths(excerptOf(words(46, joiner))), JSON.stringify(joiner)).toEqual(['excerpts/en.json 0.text']);
    }
  });

  it('counts a sentence that ends in an ellipsis or inside guillemets', () => {
    expect(paths(excerptOf('One\u2026 Two\u2026 Three\u2026'))).toEqual(['excerpts/en.json 0.text']);
    expect(paths(excerptOf('\u00abOne.\u00bb \u00abTwo.\u00bb \u00abThree.\u00bb'))).toEqual(['excerpts/en.json 0.text']);
  });

  // The United States frees a work on 1 January, 95 full years after the one it was published in. The
  // cap in src/ moves by hand each January, so this holds that it never runs ahead of the law.
  it('takes a work published in 1930 and never one whose 95 years have not passed', () => {
    const published = (year: number): RefsData => ({ ...empty, sources: [{ ...work, published: year }] });
    expect(paths(published(1930))).toEqual([]);
    expect(paths(published(new Date().getUTCFullYear() - 95))).toEqual(['sources.json 0.published']);
  });

  it('refuses a source that says nothing about its year: unknown is written as null', () => {
    const { published: _gone, ...silent } = work;
    expect(paths({ ...empty, sources: [silent] })).toEqual(['sources.json 0.published']);
  });
});

describe('the channel guide limits', () => {
  const guides = (c: object): RefsData => ({ ...empty, channels: { 'channels/en.json': [c] } });

  it('takes a canonical sample of five sentences and refuses one of six', () => {
    expect(paths(guides({ ...channel, canonical: 'One. Two. Three. Four. Five.' }))).toEqual([]);
    expect(paths(guides({ ...channel, canonical: 'One. Two. Three. Four. Five. Six.' }))).toEqual(['channels/en.json 0.canonical']);
  });

  it('refuses a variety of Spanish on an English guide', () => {
    expect(paths(guides({ ...channel, variety: 'neutral' }))).toEqual(['channels/en.json 0.variety']);
  });
});

describe('an id names one entry', () => {
  it('refuses a repeated id among principles, among examples and among channel guides', () => {
    expect(paths({ ...empty, sources: [work], principles: { 'principles/en.json': [principle, principle] } })).toEqual(['principles/en.json 1.id']);
    expect(paths({ ...empty, examples: { 'examples/en.json': [example, example] } })).toEqual(['examples/en.json 1.id']);
    expect(paths({ ...empty, channels: { 'channels/en.json': [channel, { ...channel, register: 'formal' }] } })).toEqual(['channels/en.json 1.id']);
  });
});

describe('channelFor keeps the language and the channel of the text', () => {
  const guide = (id: string, genre: string, lang: string) => Channel.parse({ ...channel, id, genre, lang });
  const all = [guide('en-email', 'email', 'en'), guide('en-follow-up', 'follow-up', 'en'), guide('es-email', 'email', 'es')];

  it('gives each text its own guide', () => {
    expect(channelFor(all, { genre: 'email', lang: 'es', register: 'neutral' })?.id).toBe('es-email');
    expect(channelFor(all, { genre: 'follow-up', lang: 'en', register: 'neutral' })?.id).toBe('en-follow-up');
    expect(channelFor(all, { genre: 'whatsapp', lang: 'en', register: 'neutral' })).toBeUndefined();
  });
});

describe('principlesFor on data that skipped the validator', () => {
  const casual = Source.parse({ ...work, id: 'casual-work', use: 'principles', scope: { genres: ['email'], registers: ['casual'] } });
  const plain = Source.parse({ ...work, use: 'principles' });

  it('drops a lesson when any one of its sources does not reach the register', () => {
    const query = { lang: 'en', genre: 'email', register: 'formal' } as const;
    const lesson = Principle.parse({ ...principle, registers: ['formal'], sources: ['plain-work'] });
    expect(principlesFor([lesson], [plain, casual], query)).toEqual([lesson]);
    expect(principlesFor([{ ...lesson, sources: ['plain-work', 'casual-work'] }], [plain, casual], query)).toEqual([]);
  });

  it('shows no voseo lesson to a text of no particular variety', () => {
    const voseo = Principle.parse({ ...principle, lang: 'es', variety: 'rioplatense' });
    const query = { lang: 'es', genre: 'email', register: 'neutral' } as const;
    expect(principlesFor([voseo], [plain], { ...query, variety: 'rioplatense' })).toEqual([voseo]);
    expect(principlesFor([voseo], [plain], query)).toEqual([]);
  });
});
