// validate, promote and stats print text from files that a pull request can add: an id, a key, a
// file name, a prompt version. A control character in it would move the cursor of the terminal, or
// of the CI log, and write over what the command said.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../src/commands.ts';
import { reportsDir } from '../src/files.ts';
import { copyCatalog } from './helpers/catalog-dir.ts';

/** Erases two lines and prints the line validate prints for a good catalogue. */
const HOSTILE = 'x\u001b[2K\u001b[1A\u001b[2Kcatalogue valid: 5 keyword\u001b[8m';
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await copyCatalog());
});
afterEach(async () => {
  await cleanup();
});

/** The lines a command prints. An error is one text with a line per problem. */
async function lines(...argv: string[]): Promise<string[]> {
  const printed: string[] = [];
  const io: CliIo = { out: (l) => printed.push(l), err: (l) => printed.push(l), apiKey: null, log: () => {} };
  await runCli([...argv, '--dir', dir], io);
  return printed.flatMap((text) => text.split('\n'));
}

/** `printed` holds the hostile text with its control characters written as escapes, and no real one. */
function expectEscaped(printed: readonly string[]): void {
  expect(printed.join('\n')).toContain('\\u001b[2K');
  for (const l of printed) expect(l).not.toMatch(CONTROL);
}

describe('text from a catalogue file that is not valid', () => {
  it('validate escapes the control characters of an id', async () => {
    await writeFile(join(dir, 'keywords', 'fake.json'), JSON.stringify({ id: HOSTILE }));
    expectEscaped(await lines('validate'));
  });

  it('validate escapes the control characters of an unknown key', async () => {
    await writeFile(join(dir, 'keywords', 'fake.json'), JSON.stringify({ id: 'fake', [HOSTILE]: 1 }));
    expectEscaped(await lines('validate'));
  });

  it('promote escapes them in the error it stops with', async () => {
    await mkdir(join(dir, '_candidates', 'cards'), { recursive: true });
    await writeFile(join(dir, '_candidates', 'cards', 'fake.json'), JSON.stringify({ id: HOSTILE }));
    expectEscaped(await lines('promote', '--entity', 'card', '--all'));
  });
});

describe('a line break or a one-character sequence in a catalogue file', () => {
  // A line break forges a whole line with no escape sequence. U+009B does the work of ESC and "["
  // in one character, and U+007F is the control character just before that range.
  const FORGED = 'x\ncatalogue valid: 5 keyword\r\u009b2K\u007f';

  it.each([
    ['validate, in an id', ['keywords'], { id: FORGED }, ['validate']],
    ['validate, in an unknown key', ['keywords'], { id: 'fake', [FORGED]: 1 }, ['validate']],
    ['promote, in an id', ['_candidates', 'cards'], { id: FORGED }, ['promote', '--entity', 'card', '--all']],
  ])('%s: stays inside the line of its problem', async (_name, folder, entry, argv) => {
    await mkdir(join(dir, ...folder), { recursive: true });
    await writeFile(join(dir, ...folder, 'fake.json'), JSON.stringify(entry));
    const printed = await lines(...argv);
    expect(printed.join('\n')).toContain('x\\u000acatalogue valid: 5 keyword\\u000d\\u009b2K\\u007f');
    for (const l of printed) {
      expect(l).not.toMatch(/^catalogue valid/);
      expect(l).not.toMatch(CONTROL);
    }
  });
});

describe('text from a report', () => {
  beforeEach(async () => {
    await mkdir(reportsDir(dir), { recursive: true });
  });

  it('stats escapes the prompt version and the rule names', async () => {
    const report = {
      run: 'r',
      jobId: '3f2b8f5e-3c1a-4f0e-9b57-0d6d4d1f2a11',
      entity: 'card',
      promptVersion: `v1${HOSTILE}`,
      createdAt: '2026-10-20T10:00:00.000Z',
      model: 'm',
      effort: 'low',
      costUsd: null,
      usageId: 'u',
      failure: null,
      requested: 1,
      returned: 1,
      ignored: 0,
      accepted: [],
      unwritten: [],
      passRate: 0,
      rejections: [{ index: 0, id: null, problems: [{ stage: 'rules', where: 'x', path: '', message: 'm', rule: `rule${HOSTILE}` }] }],
    };
    await writeFile(join(reportsDir(dir), 'r.json'), JSON.stringify(report));
    const printed = await lines('stats');
    expect(printed.join('\n')).toContain('0/1');
    expectEscaped(printed);
  });

  it('stats escapes the name of a file that is not a report', async () => {
    await writeFile(join(reportsDir(dir), `bad${HOSTILE}.json`), '{}');
    const printed = await lines('stats');
    expect(printed.join('\n')).toContain('not a valid report');
    expectEscaped(printed);
  });
});
