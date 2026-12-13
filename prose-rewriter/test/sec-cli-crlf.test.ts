// Security review (OWASP LLM10:2026 Improper Output Handling), second pass on sec-rewriter-03: the
// CLI's text report writes a control character as its \u escape, so a model cannot send the
// terminal a command. A line break is not such a character, in either form: a draft saved with
// Windows line endings (CRLF) keeps them, and the rewritten text must print as written, with no
// "\u000d" at the end of each line. A lone carriage return, which can overwrite the line on screen,
// is still escaped. Every text is fictional: Valeria Sosa Pereyra is the fictional CV of
// evals/cases/cv/.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXIT, loadRefs, runCli, type CliDeps } from '../src/cli.ts';
import { scriptedGateway, type Script } from './scripted-gateway.ts';

const CV_ES = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const REFS = loadRefs(new URL('../../', import.meta.url));
const SINERGIAS = 'Quería comentarte que me apasiona potenciar sinergias.';
const LINES = ['Hola Marta, espero que estés bien.', SINERGIAS, 'El sitio de la panadería ya carga en 1,6 s.', '¿Lo vemos el jueves?'];
const CRLF_DRAFT = `${LINES.join('\r\n')}\r\n`;
const CV_PATH = '/home/fiction/cv-valeria.md';
const ARGS = ['--genre', 'whatsapp', '--lang', 'es', '--variety', 'rioplatense', '--cv', CV_PATH, '--mode', 'minimo', 'draft.txt'];

async function run(script: Script): Promise<{ code: number; out: string }> {
  const scripted = scriptedGateway(script);
  let out = '';
  const files: Record<string, string> = { 'draft.txt': CRLF_DRAFT, [CV_PATH]: CV_ES };
  const deps: CliDeps = {
    apiKey: 'sk-fixture',
    readFile: (path) => {
      const content = files[path];
      if (content === undefined) throw new Error('ENOENT');
      return content;
    },
    stdout: (s) => (out += s),
    stderr: () => undefined,
    gateway: () => scripted.gateway,
    refs: () => REFS,
  };
  const code = await runCli(ARGS, deps);
  return { code, out };
}

describe('the CLI text report over a draft with CRLF line endings', () => {
  it('prints the rewritten text with its line breaks, not with an escape per line', async () => {
    const r = await run({
      'rewrite.edit': [{ data: { edits: [{ sentenceId: 1, before: SINERGIAS, after: 'Quería contarte que el sitio está listo.', reason: 'fix the set phrase' }] } }],
    });
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).not.toContain('\\u000d');
    const printed = r.out.split(/\r?\n/u);
    expect(printed.slice(0, 4)).toEqual(['Hola Marta, espero que estés bien.', 'Quería contarte que el sitio está listo.', LINES[2], LINES[3]]);
  });

  it('still escapes a lone carriage return in a reason', async () => {
    const r = await run({
      'rewrite.edit': [{ data: { edits: [{ sentenceId: 1, before: SINERGIAS, after: 'Quería contarte que el sitio está listo.', reason: 'fix the\r set phrase' }] } }],
    });
    expect(r.out).toContain('fix the\\u000d set phrase');
  });
});
