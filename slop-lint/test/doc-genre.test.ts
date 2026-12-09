// The doc profile, for internal documents such as a design, a report or a handoff (D19, decided by
// the maintainer on 4 December 2026). Each test pins one choice of GENRE_PROFILES.doc and checks
// the same words against the cover letter, which keeps every rule, so a test fails if the rule
// stops firing there as well.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LabeledSet } from '../scripts/genre-eval.ts';
import { settingsFor } from '../src/config.ts';
import { EVIDENCE_TAGS } from '../src/genres.ts';
import { lint } from '../src/lint.ts';
import type { Genre, Lang, LintResult } from '../src/types.ts';

const matches = (text: string, lang: Lang, genre: Genre, id: string) =>
  lint(text, { lang, genre })
    .findings.filter((f) => f.ruleId === id)
    .map((f) => f.match);
const ids = (text: string, lang: Lang, genre: Genre) => lint(text, { lang, genre }).findings.map((f) => f.ruleId);

describe('evidence tags in a doc (FMT-04)', () => {
  it('leaves each evidence tag alone, which a cover letter reports as a placeholder', () => {
    for (const tag of EVIDENCE_TAGS) {
      const text = `El tablero carga en 2 segundos [${tag}].`;
      expect(matches(text, 'es', 'doc', 'FMT-04'), tag).toEqual([]);
      expect(matches(text, 'es', 'cover-letter', 'FMT-04'), tag).toEqual([`[${tag}]`]);
    }
  });

  it('still reports a placeholder and chat residue, and still disqualifies the text', () => {
    const cases: Array<[string, Lang, string]> = [
      ['Falta el dato del proveedor [COMPLETAR].', 'es', '[COMPLETAR]'],
      ['[Insert chart here]', 'en', '[Insert chart here]'],
      ['Owner: {{name}}.', 'en', '{{name}}'],
      ['Revisar el plazo [VERIFICAR].', 'es', '[VERIFICAR]'],
      ['As an AI language model, I cannot confirm the date.', 'en', 'As an AI language model'],
    ];
    for (const [text, lang, match] of cases) {
      const result = lint(text, { lang, genre: 'doc' });
      expect(result.findings.filter((f) => f.ruleId === 'FMT-04').map((f) => f.match), text).toEqual([match]);
      expect(result.disqualified, text).toBe(true);
    }
  });

  it('reports a placeholder next to a tag, and a bracket that only starts like a tag', () => {
    expect(matches('El corte duró 47 minutos [MEDIDO] [COMPLETAR].', 'es', 'doc', 'FMT-04')).toEqual(['[COMPLETAR]']);
    expect(matches('El corte duró [MEDIDO POR SOPORTE] minutos.', 'es', 'doc', 'FMT-04')).toEqual(['[MEDIDO POR SOPORTE]']);
  });
});

describe('"clave" in a doc (LEX-02)', () => {
  // Two Tier 2 words spend the budget of two per text, so the third is the one reported.
  const SPENT = 'El cambio es crucial y fundamental.';

  it('leaves the noun alone after an article or another determiner', () => {
    for (const sentence of ['Falta la clave del proveedor.', 'Cada cliente recibe una clave temporal.', 'Las claves de prueba salieron cortas.', 'El script corre sin clave.']) {
      const text = `${SPENT} ${sentence}`;
      expect(matches(text, 'es', 'doc', 'LEX-02'), sentence).toEqual([]);
      expect(matches(text, 'es', 'cover-letter', 'LEX-02'), sentence).toEqual([sentence.match(/claves?/u)?.[0]]);
    }
  });

  it('leaves the noun alone at the start of a sentence and across a line break', () => {
    for (const sentence of ['La clave del proveedor falta.', 'Falta la\nclave del proveedor.', 'Falta la  clave del proveedor.']) {
      expect(matches(`${SPENT} ${sentence}`, 'es', 'doc', 'LEX-02'), sentence).toEqual([]);
    }
  });

  it('reports the adjective after a noun that only ends like a determiner', () => {
    for (const sentence of ['Es una regla clave del plan.', 'Es una tabla clave del modelo.', 'Es un paso clave.']) {
      expect(matches(`${SPENT} ${sentence}`, 'es', 'doc', 'LEX-02'), sentence).toEqual(['clave']);
    }
  });

  it('still reports the adjective, and the rest of the Tier 2 list', () => {
    expect(matches(`${SPENT} Es un punto clave del plan.`, 'es', 'doc', 'LEX-02')).toEqual(['clave']);
    expect(matches(`${SPENT} Este paso es clave.`, 'es', 'doc', 'LEX-02')).toEqual(['clave']);
    expect(matches(`${SPENT} Hay que potenciar la venta.`, 'es', 'doc', 'LEX-02')).toEqual(['potenciar']);
  });
});

describe('a config over the doc profile', () => {
  it('applies a setting for FMT-04 or LEX-02 to the narrowed rule', () => {
    const rules = settingsFor({ genre: 'doc', ruleSettings: { 'FMT-04': 'off', 'LEX-02': { severity: 'low' } } }, 'notes.md').rules;
    const text = 'Falta [COMPLETAR]. Es crucial y fundamental. Es un punto clave.';
    const findings = lint(text, { lang: 'es', genre: 'doc', rules }).findings;
    expect(findings.filter((f) => f.ruleId === 'FMT-04')).toEqual([]);
    expect(findings.filter((f) => f.ruleId === 'LEX-02').map((f) => [f.match, f.severity])).toEqual([['clave', 'low']]);
  });
});

describe('the rules a doc turns off', () => {
  const cases: Array<[string, string, Lang]> = [
    ['FMT-05', 'Next step: load the key. Owner: the support team. Status: open until Friday.', 'en'],
    ['ORT-02', 'Propongo un botón "Exportar CSV" en la misma vista.', 'es'],
    ['FMT-01', '## Decisions\n\nThe **owner** is Irene.', 'en'],
    ['EST-09', 'After reviewing the logs, we found an expired certificate.', 'en'],
    ['EST-06', 'Why did the queue stop? The provider changed its timeout on 3 March.', 'en'],
  ];
  for (const [id, text, lang] of cases) {
    it(`turns ${id} off, which a cover letter still runs`, () => {
      expect(ids(text, lang, 'doc')).not.toContain(id);
      expect(ids(text, lang, 'cover-letter')).toContain(id);
    });
  }
});

describe('the doc set', () => {
  const human = (['es', 'en'] as const).flatMap((lang) => {
    const set = JSON.parse(readFileSync(new URL(`../fixtures/doc/${lang}.json`, import.meta.url), 'utf8')) as LabeledSet;
    return set.items.filter((i) => i.kind === 'human').map((i) => ({ lang, item: i }));
  });

  it('gets none of the D19 findings on its human texts, which a cover letter reports', () => {
    const D19 = ['FMT-04', 'LEX-02', 'ORT-02', 'FMT-05'];
    const reported = (genre: Genre) => new Set(human.flatMap(({ lang, item }) => lint(item.text, { lang, genre, ...(item.variety ? { variety: item.variety } : {}) }).findings.map((f) => f.ruleId)).filter((id) => D19.includes(id)));
    expect([...reported('doc')]).toEqual([]);
    expect([...reported('cover-letter')].sort()).toEqual(['FMT-04', 'LEX-02', 'ORT-02']);
  });

  it('disqualifies none of its human texts, where a cover letter disqualifies 8 of 12 for their evidence tags', () => {
    const disqualified = (genre: Genre) => human.filter(({ lang, item }) => lint(item.text, { lang, genre, ...(item.variety ? { variety: item.variety } : {}) }).disqualified).length;
    expect(human.length).toBe(12);
    expect(disqualified('doc')).toBe(0);
    expect(disqualified('cover-letter')).toBe(8);
  });
});

describe('--genre doc', () => {
  const cli = join(fileURLToPath(new URL('..', import.meta.url)), 'cli.ts');

  it('lints a Markdown doc, names the genre and says on stderr that the profile is experimental', () => {
    const input = '# Retry queue\n\nThe queue handled 1,240 messages in 48 hours [MEDIDO].\n';
    const r = spawnSync(process.execPath, [cli, '-', '--lang', 'en', '--format', 'markdown', '--genre', 'doc', '--json'], { input, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('slop-lint: the doc profile is experimental; the labelled set does not yet show its false positives under 2 %\n');
    const result = JSON.parse(r.stdout) as LintResult;
    expect(result.genre).toBe('doc');
    expect(result.findings).toEqual([]);
  });
});
