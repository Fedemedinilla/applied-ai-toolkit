// OFI-01 counts nominalizations per word. It counted every word of the text, so a subject line, a
// greeting or a signature went into the count, and a mail's header alone could tip it over the
// threshold. The D3 audit of 2026-12-04 found it on follow-up-es-08: "3 in 34 words", with the
// "Seguimiento" of its subject line among the three. ESP-02 already reads only the prose, and OFI-01
// now reads it the same way.
import { describe, expect, it } from 'vitest';
import { loadSets } from '../scripts/genre-eval.ts';
import { lint } from '../src/lint.ts';
import type { Lang } from '../src/types.ts';

const GENRES = ['cover-letter', 'email', 'follow-up'] as const;
type Genre = (typeof GENRES)[number];

// 33 words of prose with 2 nominalizations (conciliación, versión), under 1 per 12.
const BODY_ES =
  'Te mando la planilla de gastos de noviembre con la conciliación del banco. ' +
  'Faltan los recibos de Funes, que llegan el jueves. ' +
  'Si necesitás la versión anterior, avisame y te la reenvío hoy.';

// 34 words of prose with 1 nominalization (reconciliation).
const BODY_EN =
  'I sent the expense sheet for November with the bank reconciliation. ' +
  'The receipts from the Funes office arrive on Thursday. ' +
  'If you need the earlier version, tell me and I will resend it today.';

function ofi01(text: string, lang: Lang, genre: Genre = 'email') {
  return lint(text, { lang, genre }).findings.filter((f) => f.ruleId === 'OFI-01');
}

describe('OFI-01 reads only the prose', () => {
  it('no longer reports follow-up-es-08, whose subject line tipped the count', () => {
    const sets = loadSets(new URL('../fixtures', import.meta.url).pathname);
    const item = sets.flatMap((s) => s.items).find((i) => i.id === 'follow-up-es-08');
    expect(item).toBeDefined();
    if (item === undefined) return;
    // The premise of this case: the text opens with the subject line the audit found.
    expect(item.text.startsWith('Asunto: Seguimiento')).toBe(true);
    const options = { lang: 'es', genre: 'follow-up', ...(item.variety === undefined ? {} : { variety: item.variety }) } as const;
    expect(lint(item.text, options).findings.map((f) => f.ruleId)).not.toContain('OFI-01');
  });

  it.each(GENRES)('leaves out a signature that names a department (%s)', (genre) => {
    // The signature adds 3 nominalizations in 5 words, which took the whole text to 5 in 43.
    const text = `Hola, Marta:\n\n${BODY_ES}\n\nSaludos,\nJulián Ríos\nDirección de Administración y Planificación`;
    expect(ofi01(text, 'es', genre)).toEqual([]);
  });

  it('leaves out an English subject line and signature', () => {
    // They add 5 nominalizations, which took the whole text to 6 in 46.
    const text = `Subject: Reconciliation documentation\n\nHi Sam,\n\n${BODY_EN}\n\nBest,\nJordan Lee\nDepartment of Operations Management`;
    expect(ofi01(text, 'en')).toEqual([]);
  });

  it('leaves out the items of a list that have no final period, which FMT-01 still reports in a cover letter', () => {
    // 29 words of prose with 1 nominalization; the three items add 5 more, which took the whole text to 6 in 57.
    const text =
      'Estimada Sra. Reyes:\n\nLe escribo por el puesto de analista de datos. En Contoso Agro armé el tablero de ventas que hoy ' +
      'usan las tres sucursales cada lunes. Estos son los temas que llevé adelante:\n\n- Coordinación de la planificación comercial\n' +
      '- Gestión de la documentación de clientes\n- Implementación de la conciliación bancaria\n\nQuedo a su disposición.\nLucía Ferreyra';
    const ids = lint(text, { lang: 'es' }).findings.map((f) => f.ruleId);
    expect(ids).not.toContain('OFI-01');
    expect(ids.filter((id) => id === 'FMT-01')).toHaveLength(3);
  });

  it.each(GENRES)('still reports the same nouns when the prose says them (%s)', (genre) => {
    const text = `Hola, Marta:\n\n${BODY_ES} Lo pide la Dirección de Administración y Planificación.\n\nSaludos,\nJulián Ríos`;
    const found = ofi01(text, 'es', genre);
    expect(found).toHaveLength(1);
    expect(found[0]?.detail).toBe('5 in 41 words of prose');
  });

  it('still reports them in English', () => {
    const text = `Subject: Reconciliation documentation\n\nHi Sam,\n\n${BODY_EN} It goes to the Department of Operations Management.\n\nBest,\nJordan Lee`;
    const found = ofi01(text, 'en');
    expect(found).toHaveLength(1);
    expect(found[0]?.detail).toBe('4 in 42 words of prose');
  });

  it('needs 24 words of prose before it counts, whatever the signature adds', () => {
    // 13 words of prose with 3 nominalizations, and 14 more words in the greeting and the signature.
    const text =
      'Hola, Marta:\n\nAdjunto la conciliación y la planificación de la distribución. Cualquier duda me avisás.\n\n' +
      'Saludos,\nJulián Ríos\nDirección de Administración y Planificación\nDistribuidora Fabrikam, sede Rosario';
    expect(ofi01(text, 'es')).toEqual([]);
  });

  it('needs 24 words of prose in English too', () => {
    // 16 words of prose with 3 nominalizations, and 13 more words in the greeting and the signature.
    const text =
      'Hi Sam,\n\nAttached is the reconciliation and the documentation of the distribution. Tell me if anything is missing.\n\n' +
      'Best,\nJordan Lee\nDepartment of Operations Management\nNorthwind Analytics, Rosario office';
    expect(ofi01(text, 'en')).toEqual([]);
  });

  it('points at the prose, from its first sentence to its last, and not at the greeting or the signature', () => {
    const last = 'Lo pide la Dirección de Administración y Planificación.';
    const text = `Hola, Marta:\n\n${BODY_ES} ${last}\n\nSaludos,\nJulián Ríos`;
    const [found] = ofi01(text, 'es');
    expect(found).toBeDefined();
    if (found === undefined) return;
    expect(text.slice(found.start, found.end)).toBe(`${BODY_ES} ${last}`);
  });
});
