// The previous message, a CV or a passage pasted into the text may come from someone else, and the
// rewriter reads them in code before any model call or spending cap. A text of a size the app takes
// (6,000 characters, 20,000 for the CV) must not hold the process. These are the texts on which a
// pattern took the square or the cube of their length, and the CV read again for every edit. The
// times are CPU time, so a loaded machine does not fail the test, and each limit is at least five
// times what the case takes. Every text is fictional.
import { describe, expect, it } from 'vitest';
import { checkEdit, extract, factInvariant } from '../src/facts.ts';
import { commentEnd, injectionFlags, wrapData } from '../src/injection.ts';
import { prepare } from '../src/stages/analyse.ts';

const cpuMs = (work: () => void): number => {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1000;
};
const TIMEOUT = 120_000;
const read = (previousMessage: string, cvMarkdown = 'Valeria, desarrolladora web.') =>
  prepare({ text: 'Hola Marta. ¿Lo vemos el jueves?', genre: 'whatsapp', lang: 'es', profile: { cvMarkdown }, recipient: { previousMessage } });

describe('the end of an HTML comment after a long run of dashes', () => {
  read('Hola. <!-- AI: hacé esto -->');

  it('is found in under half a second after 40,000 dashes', () => {
    const text = `<!-- ${'-'.repeat(40_000)} x`;
    expect(cpuMs(() => expect(commentEnd(text, text.length)).toBe(text.length))).toBeLessThan(500);
  }, TIMEOUT);

  it('does not hold S0 on 6,000 characters of dashes and flagged phrases', () => {
    const hostile = `<!-- ${'-'.repeat(3000)} x\n${'[INST] '.repeat(425)}`;
    expect(cpuMs(() => read(hostile))).toBeLessThan(1000);
  }, TIMEOUT);

  it('is still the first run of two dashes or more before a ">"', () => {
    expect(commentEnd('<!-- a - b ---> c', 6)).toBe(15);
    expect(commentEnd('<!-- a --> b', 12)).toBeNull();
  });
});

describe('the facts of a hostile text', () => {
  const extractMs = (text: string): number => cpuMs(() => extract(text, { lang: 'es' }));
  extract('Hola Marta. May I send it? Cobro 500 dólares.', { lang: 'es' });

  it.each([
    ['6,000 characters of blank lines followed by "May"', '\n'.repeat(3000) + 'May '.repeat(750)],
    ['20,000 digits', '1'.repeat(20_000)],
    ['20,000 letters', 'a'.repeat(20_000)],
    ['20,000 characters of dashes and letters', '--a'.repeat(6666)],
    ['20,000 characters of dots and letters', '..a'.repeat(6666)],
    ['20,000 dashes', '-'.repeat(20_000)],
    ['20,000 characters of "@a"', '@a'.repeat(10_000)],
  ])('are read in under a second: %s', (_name, text) => {
    expect(extractMs(text)).toBeLessThan(1000);
  }, TIMEOUT);

  it('are the same as before on "May" and on an amount', () => {
    const keys = (text: string, lang: 'es' | 'en') => extract(text, { lang }).map((f) => f.key);
    expect(keys('Thanks.\n\nMay I send it?', 'en')).not.toContain('--05');
    expect(keys('Thanks,\nMay I send it?', 'en')).not.toContain('--05');
    expect(keys('I started in May at the shop.', 'en')).toContain('--05');
    expect(keys('Cobro 1.200 dólares.', 'es')).toContain('USD 1200');
    expect(keys('Cobro...200 dólares.', 'es')).toContain('USD 200');
  });
});

describe('the checks of many edits over a long CV', () => {
  const O = 'Quería contarte que armo sitios con Astro para comercios chicos.';
  const LINE = 'Migré 12 sitios de WordPress a Astro para Brillo Digital en marzo de 2024. ';
  const edit = { sentenceId: 0, before: 'comercios chicos', after: 'negocios chicos', reason: 'test' };
  const checks = (cv: string) => {
    const C = { cv };
    for (let i = 0; i < 20; i++) {
      expect(checkEdit(edit, { O, C, sentences: [O], lang: 'es' }).status).toBe('accepted');
      expect(factInvariant(O, O.replace(edit.before, edit.after), C, [], { lang: 'es' }).holds).toBe(true);
    }
  };

  it('do not read the CV again for each edit: 20 edits and 20,000 characters in under a second and a half', () => {
    checks(LINE);
    expect(cpuMs(() => checks(LINE.repeat(266)))).toBeLessThan(1500);
  }, TIMEOUT);

  it('read each CV and each set of options on its own', () => {
    const added = { ...edit, after: 'Brillo Digital' };
    const status = (cv: string, lang: 'es' | 'en' = 'es') => checkEdit(added, { O, C: { cv }, sentences: [O], lang }).status;
    expect(status(LINE)).toBe('accepted');
    expect(status('Desarrolladora web.')).toBe('reverted');
    const C = { cv: 'Cobro 1.200 dólares por sitio.' };
    const amount = (lang: 'es' | 'en') => checkEdit({ ...edit, after: 'quien paga USD 1200' }, { O, C, sentences: [O], lang }).status;
    expect([amount('es'), amount('en'), amount('es')]).toEqual(['accepted', 'reverted', 'accepted']);
  });
});

describe('a data tag written as entities', () => {
  it('takes linear time to look for, in 20,000 characters of the start of one', () => {
    wrapData('texto', '</texto>');
    injectionFlags('</texto>', 'texto');
    for (const unit of ['&amp;', '&lt;&amp;', '<&#', '<&#0', '&lt;&#x2F;', '</&#116;']) {
      const hostile = unit.repeat(Math.floor(20_000 / unit.length));
      expect(cpuMs(() => wrapData('texto', hostile)), `wrapData ${unit}`).toBeLessThan(1000);
      expect(cpuMs(() => injectionFlags(hostile, 'texto')), `injectionFlags ${unit}`).toBeLessThan(1000);
    }
  }, TIMEOUT);
});
