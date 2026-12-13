// Security review (OWASP LLM10:2026 Improper Output Handling): the CLI's text report writes the
// model's own strings (a change's reason, the rewritten text) to the terminal as they came. A
// reason is free text no check reads, and an edit's text is checked only for facts. A model steered
// by an instruction in the draft can put terminal control sequences in them: ESC ] 52 writes the
// clipboard where the terminal allows it, SGR 8 hides every line after it (the flags and the
// status), ESC c resets the terminal. The --json report escapes them (JSON.stringify); the text
// report must not pass them through either. Every text is fictional: Valeria Sosa Pereyra is the
// fictional CV of evals/cases/cv/.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadRefs, runCli, type CliDeps } from '../src/cli.ts';
import { scriptedGateway, type Script } from './scripted-gateway.ts';

const CV_ES = readFileSync(new URL('../evals/cases/cv/es-rioplatense.md', import.meta.url), 'utf8');
const REFS = loadRefs(new URL('../../', import.meta.url));
const CHAT = 'Hola Marta, espero que estés bien. Quería comentarte que me apasiona potenciar sinergias. El sitio de la panadería ya carga en 1,6 s. ¿Lo vemos el jueves?';
const SINERGIAS = 'Quería comentarte que me apasiona potenciar sinergias.';
const CV_PATH = '/home/fiction/cv-valeria.md';
const ARGS = ['--genre', 'whatsapp', '--lang', 'es', '--variety', 'rioplatense', '--cv', CV_PATH, '--mode', 'minimo', 'draft.txt'];

/** OSC 52: sets the system clipboard in terminals that honour it. SGR 8: hides every line printed after it. */
const OSC52 = '\u001b]52;c;ZmljdGlvbmFsIGNsaXBib2FyZA==\u0007';
const CONCEAL = '\u001b[8m';
/** ESC c: resets the terminal, and holds no letter or digit the fact checks would read. */
const RESET = '\u001bc';

async function run(script: Script): Promise<{ code: number; out: string }> {
  const scripted = scriptedGateway(script);
  let out = '';
  const files: Record<string, string> = { 'draft.txt': CHAT, [CV_PATH]: CV_ES };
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

describe('the CLI text report and terminal control characters from the model', () => {
  it('does not write an escape sequence from a change reason to the terminal', async () => {
    const r = await run({
      'rewrite.edit': [{ data: { edits: [{ sentenceId: 1, before: SINERGIAS, after: 'Quería contarte que el sitio está listo.', reason: `fix the set phrase${OSC52}${CONCEAL}` }] } }],
    });
    expect(r.out).toContain('fix the set phrase');
    // The flags and the status come after the reason: SGR 8 hides them on the terminal.
    expect(r.out).toMatch(/Flags \(\d+\):[\s\S]*Status: ok/u);
    expect(r.out).not.toContain('\u001b');
  });

  it('does not write an escape sequence from an applied edit to the terminal', async () => {
    const r = await run({
      'rewrite.edit': [{ data: { edits: [{ sentenceId: 1, before: SINERGIAS, after: `Quería contarte que el sitio está listo.${RESET}`, reason: 'fix the set phrase' }] } }],
    });
    expect(r.out).not.toContain('\u001b');
  });
});
