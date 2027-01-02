// SEG-01 and SEG-02: a follow-up that opens with a formula, and one that points at "my previous
// email" without saying what it was about. The sources were read on 2 January 2027 and are quoted in
// research/genres.md, fourth pass. Every name and company below is fictional.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import type { Genre, Lang } from '../src/types.ts';

const hits = (id: string, text: string, lang: Lang, genre: Genre = 'follow-up') =>
  lint(text, { lang, genre }).findings.filter((f) => f.ruleId === id).map((f) => [f.match, f.level, f.severity]);

const mail = (body: string, lang: Lang) => (lang === 'en' ? `Hi Dana,\n\n${body}\n\nBest,\nSam` : `Hola, Laura:\n\n${body}\n\nSaludos,\nAna`);

describe('SEG-01, empty follow-up openers', () => {
  const formulas: Array<[Lang, string, string]> = [
    ['en', 'Just following up on our conversation.', 'Just following up'],
    ['en', 'I’m just following up.', 'just following up'],
    ['en', 'Just checking in on the quote.', 'Just checking in'],
    ['en', 'Just checking in about the quote.', 'Just checking in'],
    ['en', 'Just checking in with you.', 'Just checking in'],
    ['en', 'Just checking in to see where things stand.', 'Just checking in'],
    ...['!', '?', ',', '…', '', ' \nThe quote is ready.'].map((after): [Lang, string, string] => ['en', `Just checking in${after}`, 'Just checking in']),
    ['en', 'I just wanted to follow up on how the project is going.', 'I just wanted to follow up'],
    ['en', 'Just wanted to follow up.', 'Just wanted to follow up'],
    ['en', 'I just wanted to check in.', 'I just wanted to check in'],
    ['en', 'Hey, just bumping this!', 'just bumping this'],
    ['en', 'I know you are busy, so I wanted to bump this to the top of your inbox.', 'I wanted to bump this'],
    ['en', 'Just wanted to bump this.', 'Just wanted to bump this'],
    ...['viste mi correo', 'vio mi mensaje', 'habías visto mi mail', 'habia visto el correo', 'has visto este mensaje', 'ha visto mi e-mail', 'pudiste ver mi correo', 'pudo ver mi email', 'lo viste', 'la pudo ver', 'ya lo habías visto', 'pudiste verlo', 'pudo verla'].map(
      (seen): [Lang, string, string] => ['es', `Solo quería saber si ${seen}.`, `Solo quería saber si ${seen}`],
    ),
    ['es', 'Sólo queria saber si lo viste.', 'Sólo queria saber si lo viste'],
    ...['Te', 'Le', 'Les'].map((who): [Lang, string, string] => ['es', `${who} escribo para dar seguimiento.`, `${who} escribo para dar seguimiento`]),
    ['es', 'Le escribo para hacerle un seguimiento.', 'Le escribo para hacerle un seguimiento'],
    ['es', 'Solo quería hacer un seguimiento.', 'Solo quería hacer un seguimiento'],
    ['es', 'Sólo queria darte seguimiento.', 'Sólo queria darte seguimiento'],
    ...['propuesta', 'mensaje', 'correo', 'mail'].map((what): [Lang, string, string] => ['es', `Hago seguimiento de mi ${what}.`, `Hago seguimiento de mi ${what}`]),
    ['es', 'Hago un seguimiento de mi propuesta.', 'Hago un seguimiento de mi propuesta'],
    ...['mensaje', 'correo', 'mail', 'e-mail'].map((what): [Lang, string, string] => ['es', `Retomo mi ${what} anterior para reiterar mi interés.`, `Retomo mi ${what} anterior`]),
    ['es', 'Perdón por molestar, sé que estás con mil cosas.', 'Perdón por molestar'],
    ...['te', 'lo', 'la', 'los', 'las'].map((whom): [Lang, string, string] => ['es', `Perdon por molestar${whom} de nuevo.`, `Perdon por molestar${whom}`]),
  ];

  it('reports each formula at level 2, severity low, in a follow-up', () => {
    for (const [lang, body, match] of formulas) expect(hits('SEG-01', mail(body, lang), lang), body).toEqual([[match, 2, 'low']]);
  });

  it('runs in follow-up only', () => {
    for (const genre of ['cover-letter', 'email', 'whatsapp', 'doc'] as const) {
      for (const [lang, body] of formulas) expect(hits('SEG-01', mail(body, lang), lang, genre), `${genre}: ${body}`).toEqual([]);
    }
  });

  it('leaves the plain wording near each formula alone', () => {
    const plain: Array<[Lang, string]> = [
      ['en', 'Following up on our call, I kept thinking about the season.'],
      // Grammarly gives this one as the replacement.
      ['en', 'I wanted to circle back on the timeline we discussed.'],
      ['en', 'I was just following up a lead when the site went down.'],
      ['en', 'We were just following up a lead.'],
      ['en', 'I have been just following up leads.'],
      ['en', 'I am just checking in at the hotel.'],
      ['en', 'I am just checking in for my flight.'],
      ['en', 'I am just checking in online.'],
      ['en', 'Please adjust checking in.'],
      ['en', 'I just wanted to check in the code.'],
      ['en', 'I just wanted to check in at the front desk.'],
      ['es', 'Solo quería saber si el jueves te queda bien.'],
      ['es', 'Solo quería saber si viste el partido.'],
      ['es', 'Solo quería saber si ya vio al médico.'],
      ['es', 'Retomo el mail del presupuesto porque me quedé pensando en la temporada.'],
      ['es', 'Hago seguimiento de los pedidos con una planilla.'],
      ['es', 'Te escribo para dar la fecha.'],
      ['es', 'Escribo para dar seguimiento a los casos del hospital.'],
      ['es', 'Perdón por la demora.'],
      ['es', '¿Alguna novedad?'],
    ];
    for (const [lang, body] of plain) expect(hits('SEG-01', mail(body, lang), lang), body).toEqual([]);
  });

  it('reads an opener that is the whole text', () => {
    expect(hits('SEG-01', 'Just checking in', 'en')).toEqual([['Just checking in', 2, 'low']]);
  });

  it('leaves a quoted formula alone', () => {
    expect(hits('SEG-01', mail('My manager told me to stop writing "just following up" in every mail.', 'en'), 'en')).toEqual([]);
  });
});

describe('SEG-02, a follow-up that does not say what the earlier message was about', () => {
  const unnamed: Array<[Lang, string, string]> = [
    ...['Just following up on', 'I wanted to follow up on', 'We’re circling back on', 'I just wanted to circle back to', 'I’m checking in about', 'I wanted to check in on', 'I am writing regarding', 'I am writing again about', 'Reaching out about', 'We are following up on', 'I\'m following up on', 'I wanted to follow-up on', 'Bumping', 'I wanted to bump'].map(
      (start): [Lang, string, string] => ['en', `${start} my previous email.`, 'my previous email'],
    ),
    ...['my last message', 'our earlier note', 'my previous mail', 'My last e-mail'].map((what): [Lang, string, string] => ['en', `I am following up on ${what}! Could you take a look?`, what]),
    ...['Te escribo por', 'Le escribo de nuevo por', 'Les escribo sobre', 'Hago seguimiento de', 'Solo quería hacer un seguimiento de', 'Te escribo para darte seguimiento a', 'En seguimiento de', 'Retomo'].map(
      (start): [Lang, string, string] => ['es', `${start} mi nota anterior.`, 'mi nota anterior'],
    ),
    ...['mi mensaje anterior', 'mi correo anterior', 'mi mail anterior', 'mi último mail', 'mi ultimo mensaje', 'mi última nota'].map((what): [Lang, string, string] => ['es', `Te escribo por ${what}. ¿Lo pudiste ver?`, what]),
  ];

  it('reports the unnamed message at level 2, severity low, in follow-up only', () => {
    for (const [lang, body, match] of unnamed) {
      expect(hits('SEG-02', mail(body, lang), lang), body).toEqual([[match, 2, 'low']]);
      for (const genre of ['cover-letter', 'email', 'whatsapp', 'doc'] as const) expect(hits('SEG-02', mail(body, lang), lang, genre), `${genre}: ${body}`).toEqual([]);
    }
  });

  it('reports it after a greeting on the same line, and at the end of a paragraph or of the text with no period', () => {
    const phrase = 'following up on my previous email';
    for (const text of [`Hi Dana, ${phrase}.`, `Hi Dana,\n${phrase}.`, `Hi Dana,\n\n${phrase}\n\nBest,\nSam`, `Hi Dana,\r\n\r\n${phrase}\r\n\r\nBest,\r\nSam`, phrase, `${phrase}\n`]) {
      expect(hits('SEG-02', text, 'en'), JSON.stringify(text)).toEqual([['my previous email', 2, 'low']]);
    }
    for (const before of ['Hi Dana.', 'Hi Dana!', 'Hi Dana?', 'Hi Dana…', 'Hi Dana:', 'Hi Dana, ']) {
      expect(hits('SEG-02', `${before} Following up on my previous email.`, 'en'), before).toEqual([['my previous email', 2, 'low']]);
    }
    for (const after of ['?', '…', ' .']) expect(hits('SEG-02', `Following up on my previous email${after} Thanks.`, 'en'), after).toEqual([['my previous email', 2, 'low']]);
    expect(hits('SEG-02', 'Hola Laura, te escribo por mi mensaje anterior.', 'es')).toEqual([['mi mensaje anterior', 2, 'low']]);
  });

  it('passes when the sentence gives the topic, said something first, or does not follow up on the message', () => {
    const named: Array<[Lang, string]> = [
      ['en', 'I am following up on my previous email about the stock dashboard.'],
      ['en', 'Following up on my last email\nabout the stock dashboard.'],
      ['en', 'On Tuesday I asked about the dashboard, so I am following up on my last email.'],
      ['en', 'In my last email I asked whether the report would help.'],
      ['en', 'I attached the file to my last email.'],
      ['en', 'I am writing my last message.'],
      ['en', 'I am writing this and deleting my last message!'],
      ['en', 'I am following up. Did you get my last email?'],
      ['es', 'Te escribo por mi mensaje anterior sobre el tablero.'],
      ['es', 'Te escribí el martes por el tablero y retomo mi nota anterior.'],
      ['es', 'En mi mail anterior te pregunté si te interesaba el informe.'],
      ['es', 'Adjunté el archivo en mi mensaje anterior.'],
      ['es', 'Le escribo porque no recibí mi último mail.'],
    ];
    for (const [lang, body] of named) expect(hits('SEG-02', mail(body, lang), lang), body).toEqual([]);
  });

  it('leaves a quoted one alone', () => {
    expect(hits('SEG-02', mail('My template is "Hi Dana, following up on my previous email." Please change it.', 'en'), 'en')).toEqual([]);
  });

  it('charges "Retomo mi mensaje anterior." once, as SEG-01', () => {
    const text = mail('Retomo mi mensaje anterior.', 'es');
    expect(hits('SEG-01', text, 'es')).toHaveLength(1);
    expect(hits('SEG-02', text, 'es')).toEqual([]);
  });
});

describe('both, on the labelled set', () => {
  it('report no human follow-up', () => {
    for (const lang of ['es', 'en'] as const) {
      const set = JSON.parse(readFileSync(new URL(`../fixtures/follow-up/${lang}.json`, import.meta.url), 'utf8')) as { items: Array<{ id: string; kind: string; text: string }> };
      const human = set.items.filter((i) => i.kind === 'human');
      expect(human).toHaveLength(6);
      for (const item of human) expect([...hits('SEG-01', item.text, lang), ...hits('SEG-02', item.text, lang)], item.id).toEqual([]);
    }
  });
});
