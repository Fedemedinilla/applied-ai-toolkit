// MAIL-05: the stock phrases of a sales or outreach message that promise a result and name none.
// The toolkit plan of 4 December 2026 listed four phrases slop-lint missed: "llevar tu negocio al
// siguiente nivel", "potenciar tu presencia digital", "exciting new opportunities" and "I hope you're
// doing well". The first three are here; the fourth stays out on purpose (stock-formulas.test.ts).
// Every name and company below is fictional.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import type { Genre, Lang } from '../src/types.ts';

const GENRES: readonly Genre[] = ['email', 'follow-up', 'whatsapp'];
const hits = (text: string, lang: Lang, genre: Genre, id = 'MAIL-05') => lint(text, { lang, genre }).findings.filter((f) => f.ruleId === id);

const mail = (lang: Lang, line: string) =>
  lang === 'en' ? `Hi Dana,\n\nI rebuilt the bakery site in Astro in 2024. ${line}\n\nBest,\nSam` : `Hola, Laura:\n\nRehice el sitio de la panadería en Astro en 2024. ${line}\n\nSaludos,\nAna`;

describe('MAIL-05, marketing stock phrases', () => {
  const english: Array<[string, string]> = [
    ['I can take your business to the next level.', 'take your business to the next level'],
    ['Together we can take the shop into the next level.', 'take the shop into the next level'],
    ['We took the brand to the next level.', 'took the brand to the next level'],
    ['I would love to boost your digital presence.', 'boost your digital presence'],
    ['The plan will strengthen your online presence.', 'strengthen your online presence'],
    ['Your bakery deserves a strong digital presence.', 'strong digital presence'],
    ['We help you maintain an active social media presence.', 'active social media presence'],
    ['I am open to exploring exciting new opportunities.', 'exciting new opportunities'],
    ['It is an exciting opportunity for the team.', 'exciting opportunity'],
    // Review of 4/12: capitals, a curly apostrophe inside the phrase and a line break between its words.
    ['TAKE YOUR BUSINESS TO THE NEXT LEVEL.', 'TAKE YOUR BUSINESS TO THE NEXT LEVEL'],
    ['I can take your company’s brand to the next level.', 'take your company’s brand to the next level'],
    ['I would love to boost your\ndigital presence.', 'boost your\ndigital presence'],
  ];
  const spanish: Array<[string, string]> = [
    ['Puedo llevar tu negocio al siguiente nivel.', 'llevar tu negocio al siguiente nivel'],
    ['Juntos podemos llevar la imprenta al próximo nivel.', 'llevar la imprenta al próximo nivel'],
    ['Te lo puedo llevar al siguiente nivel.', 'llevar al siguiente nivel'],
    ['Quiero potenciar tu presencia digital.', 'potenciar tu presencia digital'],
    ['La propuesta busca impulsar la presencia online de la hostería.', 'impulsar la presencia online'],
    ['Vamos a fortalecer su presencia en redes sociales.', 'fortalecer su presencia en redes sociales'],
    ['Se trata de construir una presencia digital sólida.', 'presencia digital sólida'],
    ['Estoy abierta a nuevas oportunidades emocionantes.', 'nuevas oportunidades emocionantes'],
    ['Es una emocionante oportunidad para el equipo.', 'emocionante oportunidad'],
    // Review of 4/12: the future and the conditional, which the first version missed.
    ['Potenciaremos tu presencia digital.', 'Potenciaremos tu presencia digital'],
    ['Te potenciaría la presencia online.', 'potenciaría la presencia online'],
    ['Fortaleceremos su presencia en línea.', 'Fortaleceremos su presencia en línea'],
    // Accents typed decomposed (NFD), as REG-02 accepts them.
    ['Buscamos una presencia digital so\u0301lida.', 'presencia digital so\u0301lida'],
    ['Quiero llevar tu negocio al pro\u0301ximo nivel.', 'llevar tu negocio al pro\u0301ximo nivel'],
    ['Potencia\u0301 tu presencia en li\u0301nea.', 'Potencia\u0301 tu presencia en li\u0301nea'],
  ];

  for (const genre of GENRES) {
    it(`reports each English phrase at level 2, severity low, in ${genre}`, () => {
      for (const [line, match] of english) {
        expect(hits(mail('en', line), 'en', genre).map((f) => [f.match, f.level, f.severity]), match).toEqual([[match, 2, 'low']]);
      }
    });

    it(`reports each Spanish phrase at level 2, severity low, in ${genre}`, () => {
      for (const [line, match] of spanish) {
        expect(hits(mail('es', line), 'es', genre).map((f) => [f.match, f.level, f.severity]), match).toEqual([[match, 2, 'low']]);
      }
    });
  }

  it('reports the three phrases of the plan of 4 December 2026 that it covers', () => {
    expect(hits('Quiero llevar tu negocio al siguiente nivel.', 'es', 'email').map((f) => f.match)).toEqual(['llevar tu negocio al siguiente nivel']);
    expect(hits('Vamos a potenciar tu presencia digital.', 'es', 'email').map((f) => f.match)).toEqual(['potenciar tu presencia digital']);
    expect(hits('We have exciting new opportunities for you.', 'en', 'email').map((f) => f.match)).toEqual(['exciting new opportunities']);
  });

  it('never runs on a cover letter, the default genre', () => {
    for (const [line] of english) expect(lint(mail('en', line), { lang: 'en' }).findings.map((f) => f.ruleId)).not.toContain('MAIL-05');
    for (const [line] of spanish) expect(lint(mail('es', line), { lang: 'es' }).findings.map((f) => f.ruleId)).not.toContain('MAIL-05');
  });

  it('leaves the plain wording near each phrase alone', () => {
    const plain: Array<[string, Lang]> = [
      ['The next level of the course opens in March.', 'en'],
      ['Do you have an online presence, or only the shop?', 'en'],
      ['Your digital presence today is one Instagram account with 300 followers.', 'en'],
      ['It was an exciting week for the bakery.', 'en'],
      ['There are new opportunities in the March plan.', 'en'],
      ['El curso pasa al siguiente nivel en marzo.', 'es'],
      ['Llevé la caja al otro nivel del depósito.', 'es'],
      // Review of 4/12: a level named by what follows it is a place or a tier, not a promise.
      ['Llevé la caja al siguiente nivel del depósito.', 'es'],
      ['Llevo tu pedido al próximo nivel de la planta.', 'es'],
      ['Take the ticket to the next level of support.', 'en'],
      // Review of 4/12: keeping a presence up to date is a service, not an inflated claim.
      ['I can maintain your online presence on Google Maps by updating the hours.', 'en'],
      ['¿Tenés presencia digital o solo el local?', 'es'],
      ['Hoy la presencia digital de la panadería es una cuenta de Instagram.', 'es'],
      ['Fue una semana emocionante para la panadería.', 'es'],
      ['Hay oportunidades nuevas en el plan de marzo.', 'es'],
    ];
    for (const [text, lang] of plain) for (const genre of GENRES) expect(hits(text, lang, genre), text).toEqual([]);
  });

  it('charges "potenciar tu presencia digital" once, to MAIL-05, not to LEX-02 as well', () => {
    const ids = lint(mail('es', 'Quiero potenciar tu presencia digital.'), { lang: 'es', genre: 'email' }).findings.map((f) => f.ruleId);
    expect(ids).toContain('MAIL-05');
    expect(ids).not.toContain('LEX-02');
  });

  it('leaves an "exciting opportunity" subject to MAIL-03, so it is charged once', () => {
    const text = 'Subject: Exciting opportunity\n\nHi Dana,\n\nI rebuilt the bakery site in 2024.\n\nBest,\nSam';
    const found = lint(text, { lang: 'en', genre: 'email' }).findings.filter((f) => /opportunit/iu.test(f.match));
    expect(found.map((f) => f.ruleId)).toEqual(['MAIL-03']);
  });

  it('reports nothing on the human texts of the labelled set', () => {
    const dir = new URL('../fixtures/', import.meta.url);
    for (const genre of readdirSync(dir).filter((g) => g !== 'cover-letters')) {
      for (const file of readdirSync(new URL(`${genre}/`, dir))) {
        const set = JSON.parse(readFileSync(new URL(`${genre}/${file}`, dir), 'utf8')) as { lang: Lang; genre: Genre; items: Array<{ id: string; kind: string; text: string }> };
        for (const item of set.items.filter((i) => i.kind === 'human')) expect(hits(item.text, set.lang, set.genre), item.id).toEqual([]);
      }
    }
  });
});
