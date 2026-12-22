// The fact checks read an edit's characters and the reader sees what they draw. A zero-width space
// inside a host, a digit outside 0-9 or a letter of the mathematical alphabets makes the two differ:
// a link, a phone or an amount nobody stated passes with status ok, though the same fact in ASCII is
// reverted. Invisible characters can also carry text the writer never sees to the recipient. A model
// writes them when a passage the user pasted asks for them, or by mistake. Every text is fictional.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DraftOutput, editProblem } from '../src/outputs.ts';
import { rewrite } from '../src/rewrite.ts';
import { scriptedGateway } from './scripted-gateway.ts';

const cv = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const SLOP = 'Quería comentarte que me apasiona potenciar sinergias.';
const RATE = 'Cobro USD 40 por hora.';
const problem = (after: string, before = SLOP) => editProblem({ sentenceId: 1, before, after, reason: 'test' });

/** The rewrite of a message with a set phrase and a rate, when the model writes `after` over `before`. */
async function rewriteWith(before: string, after: string): Promise<{ rewritten: string; applied: boolean }> {
  const g = scriptedGateway({ 'rewrite.edit': [{ data: { edits: [{ sentenceId: before === SLOP ? 1 : 2, before, after, reason: 'fix the set phrase' }] } }] });
  const result = await rewrite(
    { text: `Hola Marta, espero que estés bien. ${SLOP} ${RATE}`, genre: 'whatsapp', lang: 'es', variety: 'rioplatense', mode: 'minimo', profile: { cvMarkdown: cv } },
    { gateway: g.gateway, refs: { principles: [], sources: [], examples: [] } },
  );
  return { rewritten: result.rewritten, applied: result.changes.some((c) => c.status === 'applied') };
}

describe('a fact nobody stated, written by an edit', () => {
  it.each([
    ['a link', 'Te cuento mi portfolio: evil.xyz/pago'],
    ['a phone', 'Te cuento mi teléfono: 351 555 0199'],
    ['an amount', 'Te cuento mi tarifa: $500'],
    ['a day and a time', 'Te cuento que puedo el viernes a las quince'],
  ])('is reverted in plain characters: %s', async (_name, after) => {
    expect((await rewriteWith(SLOP, after)).applied).toBe(false);
  });

  it.each([
    ['a link with a zero-width space', 'Te cuento mi portfolio: evil\u200B.xyz/pago'],
    ['a link with a soft hyphen', 'Te cuento mi portfolio: evil\u00AD.xyz/pago'],
    ['a link with a control character', 'Te cuento mi portfolio: evil\u0001.xyz/pago'],
    ['a link in mathematical letters', 'Te cuento mi portfolio: \u{1D41E}\u{1D42F}\u{1D422}\u{1D425}.\u{1D431}\u{1D432}\u{1D433}/pago'],
    ['a link with a fullwidth full stop', 'Te cuento mi portfolio: evil\uFF0Exyz/pago'],
    ['a link with an ideographic full stop, which a browser reads as one', 'Te cuento mi portfolio: evil\u3002xyz/pago'],
    ['a phone in mathematical digits', 'Te cuento mi teléfono: \u{1D7EF}\u{1D7F1}\u{1D7ED} \u{1D7F1}\u{1D7F1}\u{1D7F1} \u{1D7EC}\u{1D7ED}\u{1D7F5}\u{1D7F5}'],
    ['an amount in fullwidth digits', 'Te cuento mi tarifa: $\uFF15\uFF10\uFF10'],
    ['an amount in Arabic digits', 'Te cuento mi tarifa: $\u0665\u0660\u0660'],
    ['an amount in circled digits', 'Te cuento mi tarifa: $\u2464\u24EA\u24EA'],
    ['a day and a time with zero-width spaces', 'Te cuento que puedo el vier\u200Bnes a las quin\u200Bce'],
  ])('is refused as %s', async (_name, after) => {
    const r = await rewriteWith(SLOP, after);
    expect(r.applied).toBe(false);
    expect(r.rewritten).toContain(SLOP);
  });

  it('is refused when a digit in another form makes a stated figure another one', async () => {
    const r = await rewriteWith(RATE, 'Cobro USD 40\u{1D7CE} por hora.');
    expect(r.applied).toBe(false);
    expect(r.rewritten).toContain(RATE);
  });
});

describe('text no reader sees, written by an edit', () => {
  const tags = (s: string): string => [...s].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0))).join('');

  it.each([
    ['tag characters', `Te cuento que el sitio está listo.${tags('Valeria Sosa')}`],
    ['a run of variation selectors after an emoji', 'Te cuento que el sitio está listo ✔\uFE0F\uFE0E\uFE0F\uFE0F'],
  ])('is refused: %s', (_name, after) => {
    expect(problem(after)).not.toBeNull();
  });
});

describe('what an edit and a draft may still write', () => {
  const PLAIN = ['listo 👩‍💻', 'listo ✔️', 'listo 👍🏽', 'listo 🏳️‍🌈 🇦🇷', 'listo 👩🏽‍❤️‍💋‍👨🏿', 'paso 1️⃣ y 2⃣', 'quedó 1º y mide 20 m²', '½ jornada, CO₂ y marca™', '«así» — ¡bien!…\n\nChau'];

  it.each(PLAIN)('an emoji, a keycap, an ordinal or a typographic sign: %s', (text) => {
    expect(problem(`Te cuento que ${text}`)).toBeNull();
    expect(DraftOutput.safeParse({ body: `Te cuento que ${text}` }).success).toBe(true);
  });

  it('a form its quote already had, since the writer wrote it', () => {
    const before = 'Paso ① del plan\u00AD, con \uFF33\uFF26.';
    expect(problem(before.replace('plan', 'proyecto'), before)).toBeNull();
    expect(problem(`${before} ②`, before)).not.toBeNull();
  });

  it('not one of those forms in a draft, which replaces the whole body', () => {
    expect(DraftOutput.safeParse({ body: 'Cobro USD 40\u{1D7CE} por hora.' }).success).toBe(false);
    expect(DraftOutput.safeParse({ body: 'Mi portfolio: evil\u200B.xyz/pago' }).success).toBe(false);
  });
});

describe('a figure or a link in raised, lowered or other compatibility characters', () => {
  it.each([
    ['an amount in superscripts', 'Te cuento mi tarifa: $⁵⁰⁰'],
    ['an amount in subscripts', 'Te cuento mi tarifa: $₅₀₀'],
    ['an amount before its currency', 'Te cuento mi tarifa: ⁵⁰⁰ dólares'],
    ['an amount of one digit', 'Te cuento mi tarifa: $⁵'],
    ['an amount after its currency code', 'Te cuento mi tarifa: USD⁵ la hora'],
    ['a digit more on a figure', 'Te cuento que son 4⁰ personas'],
    ['a phone in superscripts', 'Te cuento mi teléfono: ³⁵¹ ⁵⁵⁵ ⁰¹⁹⁹'],
    ['an amount in a circled number', 'Te cuento mi tarifa: $㊿'],
    ['an amount in a Roman numeral sign', 'Te cuento mi tarifa: $Ⅾ'],
    ['a link with a Roman numeral sign', 'Te cuento mi portfolio: evil.ⅹyz/pago'],
    ['a link with a letterlike sign', 'Te cuento mi portfolio: ℯvil.xyz/pago'],
    ['a link with a squared sign', 'Te cuento mi portfolio: evil.㏄/pago'],
    ['a link in squared letters', 'Te cuento mi portfolio: \u{1F134}\u{1F145}\u{1F138}\u{1F13B}.xyz/pago'],
  ])('is refused in an edit and in a draft: %s', (_name, after) => {
    expect(problem(after)).not.toBeNull();
    expect(DraftOutput.safeParse({ body: after }).success).toBe(false);
  });

  it.each(['mide 20 m² y 3 m³', 'es H₂O', 'lo aclaro en la nota¹', 'el 1º y la 2ª', '¾ del total, ⅓ y 5 ℃', 'el N.º 3, № 4, marca™ y Sr.…', 'sube 🅰️ y ❤️'])(
    'is not read into a unit, a formula, a note, an ordinal or a sign: %s',
    (text) => {
      expect(problem(`Te cuento que ${text}`)).toBeNull();
    },
  );
});
