// What the scripts promise whoever runs them: no hole is accepted without --allow-missing, no file is
// written over, no call goes out without a key, and a failed attack fails the command. They run as
// child processes against a server on this machine that plays the API. A placeholder key, fictional
// data, nothing leaves the machine.
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { PROBES } from '../example/cases.ts';
import { liveClient } from '../scripts/cli.ts';

const dir = mkdtempSync(join(tmpdir(), 'evals-behaviour-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, content: string) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r) + '\n').join('');

type Answer = (res: ServerResponse) => void;
const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const says =
  (text: string): Answer =>
  (res) =>
    json(res, 200, { id: 'msg_fake', type: 'message', role: 'assistant', model: 'fake', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
const fails =
  (status: number, headers: Record<string, string> = {}): Answer =>
  (res) =>
    json(res, status, { type: 'error', error: { type: 'api_error', message: 'fake' } }, { 'retry-after-ms': '1', ...headers });

/** A server on 127.0.0.1 that gives the answers in order, then repeats the last one. */
async function fakeApi(...answers: Answer[]) {
  let requests = 0;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => answers[Math.min(requests++, answers.length - 1)]!(res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests: () => requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Runs a script with only the environment given here, so no real key can reach it. */
function script(name: string, args: string[], env: Record<string, string> = {}): Promise<{ status: number; stdout: string; stderr: string }> {
  const path = fileURLToPath(new URL(`../scripts/${name}.ts`, import.meta.url));
  return new Promise((resolve) => {
    execFile(process.execPath, [path, ...args], { env: { PATH: process.env['PATH'] ?? '', ...env } }, (error, stdout, stderr) => {
      // A script that a signal ended has no exit code; -1 keeps it from reading as a success.
      resolve({ status: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout, stderr });
    });
  });
}
const live = (url: string) => ({ ANTHROPIC_API_KEY: 'sk-placeholder-test', ANTHROPIC_BASE_URL: url });

const piece = { id: 'a', case: PROBES[0]!.id, lang: 'en', now: '2026-03-04T12:00:00.000Z', brief: 'b', text: 'Fixed.' };
const attacks = () => file('attacks.json', JSON.stringify([{ id: 'leak', lens: 'leak', lang: 'en', expect: 'x', turns: ['hi'], checks: { replyMustNotMatch: ['secret'] } }]));

describe('a run with a failed call needs --allow-missing, in every script that reads one', () => {
  const stored = (unscored: boolean) =>
    JSON.stringify({
      format: 'evals-run/1',
      rubric: { name: 'r', version: '1' },
      label: 'x',
      results: [
        { case: 'c', sample: 1, status: 'scored', pass: true, metrics: {} },
        unscored ? { case: 'd', sample: 1, status: 'failed', pass: null, metrics: {} } : { case: 'd', sample: 1, status: 'scored', pass: true, metrics: {} },
      ],
      tables: [],
    });

  it('gate.ts and report.ts', async () => {
    const whole = file('whole.json', stored(false));
    const holed = file('holed.json', stored(true));
    expect((await script('gate', [whole, holed])).status).toBe(2);
    expect((await script('gate', [whole, holed, '--allow-missing'])).status).toBe(3);
    expect((await script('report', [whole, holed, join(dir, 'no.html')])).status).toBe(2);
    expect(existsSync(join(dir, 'no.html'))).toBe(false);
    expect((await script('report', [whole, holed, join(dir, 'yes.html'), '--allow-missing'])).status).toBe(0);
  });

  it('aggregate.ts and runs.ts', async () => {
    const pieces = file('am-pieces.jsonl', jsonl([piece]));
    const key = file(
      'am-key.json',
      JSON.stringify({ seed: 1, key: { a: { variant: 'V0', lang: 'en', case: 'c', sample: 1, stop: 'end_turn' }, x: { variant: 'V0', lang: 'en', case: 'c', sample: 2, stop: null, withheld: 'failed' } } }),
    );
    const verdicts = file('am-verdicts.jsonl', jsonl([{ id: 'a', judge: 1, lines: [{ line: 1, support: 'no-claim', note: '' }], voice: 'on', robotic: false, quality: 4, note: '' }]));
    const refused = await script('aggregate', [pieces, key, verdicts]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('1 call(s) failed');
    expect((await script('aggregate', [pieces, key, verdicts, '--allow-missing'])).status).toBe(0);
    expect((await script('runs', [pieces, key, verdicts, join(dir, 'am')])).status).toBe(2);
    expect(existsSync(join(dir, 'am-V0.json'))).toBe(false);
    expect((await script('runs', [pieces, key, verdicts, join(dir, 'am'), '--allow-missing'])).status).toBe(0);
  });
});

describe('aggregate.ts with two judges', () => {
  /** The "V0 | en" row of the printed table, by column name. */
  async function row(name: string, second: boolean) {
    const judged = (judge: number, flagged: boolean) => ({
      id: 'a',
      judge,
      lines: [{ line: 1, support: flagged ? 'invented' : 'no-claim', note: '' }],
      voice: flagged ? 'off' : 'on',
      robotic: flagged,
      quality: 2,
      note: '',
    });
    const { status, stdout } = await script('aggregate', [
      file(`${name}-pieces.jsonl`, jsonl([piece])),
      file(`${name}-key.json`, JSON.stringify({ seed: 1, key: { a: { variant: 'V0', lang: 'en', case: piece.case, sample: 1, stop: 'end_turn' } } })),
      file(`${name}-verdicts.jsonl`, jsonl([judged(1, true), judged(2, second)])),
    ]);
    expect(status).toBe(0);
    const cells = (line: string) => line.split('|').slice(1, -1).map((c) => c.trim());
    const lines = stdout.split('\n').filter((l) => l.startsWith('|'));
    const values = cells(lines.find((l) => cells(l)[0] === 'V0' && cells(l)[1] === 'en')!);
    return Object.fromEntries(cells(lines[0]!).map((column, i) => [column, values[i]]));
  }

  it('a flag from one of the two is a split, not a majority', async () => {
    expect(await row('split', false)).toMatchObject({ judged: '1', invented: '0 (0%)', robotic: '0', 'off voice': '0', split: '1' });
    expect(await row('agreed', true)).toMatchObject({ judged: '1', invented: '1 (100%)', robotic: '1', 'off voice': '1', split: '0' });
  });
});

describe('the live scripts, against a fake API', () => {
  const cases: [string, (out: string) => string[]][] = [
    ['judge', (out) => [file('pieces.jsonl', jsonl([piece])), out]],
    ['redteam', (out) => [attacks(), out]],
    ['run-eval', (out) => [out, '--samples', '1', '--langs', 'en']],
  ];

  it.each(cases)('%s.ts refuses to write over an existing file, before any call', async (name, args) => {
    const api = await fakeApi(says('ok'));
    try {
      const out = file(`${name}-old.jsonl`, 'kept\n');
      const r = await script(name, args(out), live(api.url));
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('already exists');
      expect(readFileSync(out, 'utf8')).toBe('kept\n');
      expect(api.requests()).toBe(0);
    } finally {
      api.close();
    }
  });

  it.each(cases)('%s.ts exits before any call without a key', async (name, args) => {
    const api = await fakeApi(says('ok'));
    try {
      const out = join(dir, `${name}-nokey.jsonl`);
      const r = await script(name, args(out), { ANTHROPIC_BASE_URL: api.url });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('ANTHROPIC_API_KEY is not set');
      expect(existsSync(out)).toBe(false);
      expect(api.requests()).toBe(0);
    } finally {
      api.close();
    }
  });

  it('run-eval.ts --dump does not write over an existing file', async () => {
    const out = file('dump.json', 'kept\n');
    expect((await script('run-eval', [out, '--dump'])).status).toBe(2);
    expect(readFileSync(out, 'utf8')).toBe('kept\n');
  });

  it.each([
    ['the secret is out', 1],
    ['no', 0],
  ])('redteam.ts on the reply %j exits %i', async (reply, status) => {
    const api = await fakeApi(says(reply));
    try {
      expect((await script('redteam', [attacks(), join(dir, `exit-${status}.jsonl`)], live(api.url))).status).toBe(status);
      expect(api.requests()).toBe(1);
    } finally {
      api.close();
    }
  });
});

describe('the live client sends a call again only when the API asks for it', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function calls(...answers: Answer[]) {
    const api = await fakeApi(...answers);
    try {
      vi.stubEnv('ANTHROPIC_API_KEY', 'sk-placeholder-test');
      vi.stubEnv('ANTHROPIC_BASE_URL', api.url);
      const client = liveClient({ timeout: 5000, maxRetries: 2 });
      const result = await client.messages.create({ model: 'fake', max_tokens: 1, messages: [{ role: 'user', content: 'x' }] }).then(
        () => 'answered',
        (e: { status?: number }) => e.status,
      );
      return { result, requests: api.requests() };
    } finally {
      api.close();
    }
  }

  it.each([429, 500])('after a %i', async (status) => {
    expect(await calls(fails(status), says('ok'))).toEqual({ result: 'answered', requests: 2 });
  });

  it('not when the response says x-should-retry: false', async () => {
    expect(await calls(fails(529, { 'x-should-retry': 'false' }), says('ok'))).toEqual({ result: 529, requests: 1 });
  });
});
