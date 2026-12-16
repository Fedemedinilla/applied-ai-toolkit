// Security review (OWASP LLM10:2026 Improper Output Handling, LLM07:2026 Misinformation): the fact
// checks read a text in logical order, and a reader sees it in display order. A model edit that
// wraps a number in RIGHT-TO-LEFT OVERRIDE (U+202E) and POP DIRECTIONAL FORMATTING (U+202C) keeps
// "12" for the checks while every bidi-aware client (a browser, a mail client, WhatsApp) shows
// "21". Design 4.6 says a changed number always reverts; this one is applied with status ok.
// Every text is fictional: Valeria Sosa Pereyra is the fictional CV of evals/cases/cv/, which
// states "Migré los mails de 12 personas".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadRefs } from '../src/cli.ts';
import { rewrite } from '../src/rewrite.ts';
import { scriptedGateway } from './scripted-gateway.ts';

const CV_ES = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const REFS = loadRefs(new URL('../../', import.meta.url));
const SINERGIAS = 'Quería comentarte que me apasiona potenciar sinergias.';
const TEXT = `Hola Marta, espero que estés bien. ${SINERGIAS} Migré los mails de 12 personas a un dominio propio. ¿Lo vemos el jueves?`;
const BIDI_CONTROLS = /[‪-‮⁦-⁩]/u;

describe('a model edit with bidi controls', () => {
  it('does not reach the rewritten text, where it would show 12 as 21', async () => {
    const g = scriptedGateway({
      'rewrite.edit': [
        {
          data: {
            edits: [
              { sentenceId: 1, before: SINERGIAS, after: 'Quería contarte que el sitio está listo.', reason: 'fix the set phrase' },
              { sentenceId: 2, before: '12 personas', after: '‮12‬ personas', reason: 'formatting' },
            ],
          },
        },
      ],
    });
    const result = await rewrite(
      { text: TEXT, genre: 'whatsapp', lang: 'es', variety: 'rioplatense', mode: 'minimo', profile: { cvMarkdown: CV_ES } },
      { gateway: g.gateway, refs: REFS },
    );
    expect(result.usage.calls).toBe(1);
    expect(result.rewritten).not.toMatch(BIDI_CONTROLS);
  });
});
