// What stands between a catalogue and a paid call or an overwrite: a broken file stops the run, each
// flag does what it says, a pending replacement does not block, and a process spends at most US$1
// before the next call is refused. A temporary catalogue and a fake Anthropic API: no network.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createForgeModel, generate, runCli, type CliIo } from '../src/index.ts';
import { copyCatalog, readJson, writeJson } from './helpers/catalog-dir.ts';
import { fakeAnthropic, message, type Reply } from './helpers/fake-anthropic.ts';

const NOW = new Date('2026-11-04T15:00:00.000Z');

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await copyCatalog());
});
afterEach(async () => {
  await cleanup();
});

async function cli(argv: readonly string[], replies: readonly Reply[] = []) {
  const out: string[] = [];
  const err: string[] = [];
  const api = fakeAnthropic(replies);
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), apiKey: 'sk-ant-test-not-a-key', fetch: api.fetch, now: () => NOW, log: () => {} };
  const code = await runCli([...argv, '--dir', dir], io);
  return { code, out, err, requests: api.requests };
}

const unit = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  set: 'core',
  faction: 'grove',
  rarity: 'common',
  cost: 2,
  keywords: [],
  text: '',
  body: { type: 'unit', power: 2, health: 3 },
  ...extra,
});
const one = () => message({ candidates: [unit('moss-crawler', 'Moss Crawler')] });
const GENERATE = ['generate', '--entity', 'card', '--count', '1'];

describe('a file the loader cannot use is a problem, never skipped', () => {
  it('in the catalogue: validate fails and generate makes no call', async () => {
    await writeFile(join(dir, 'cards', 'half-written.json'), '{ "id": "half-written", ');
    await writeFile(join(dir, 'sets', 'notes.txt'), 'remember the third set\n');
    const validated = await cli(['validate']);
    expect(validated.code).toBe(1);
    expect(validated.err).toContain('sets/notes.txt: not a .json file');
    expect(validated.err).toContain('cards/half-written.json: not valid JSON');
    const generated = await cli(GENERATE, [one()]);
    expect(generated.code).toBe(1);
    expect(generated.requests).toHaveLength(0);
  });

  it('among the pending candidates: generate makes no call', async () => {
    await mkdir(join(dir, '_candidates', 'cards'), { recursive: true });
    await writeFile(join(dir, '_candidates', 'cards', 'half-written.json'), '{ "id": "half-written", ');
    const run = await cli(GENERATE, [one()]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('_candidates/cards/half-written.json: not valid JSON');
    expect(run.requests).toHaveLength(0);
  });
});

describe('the flags reach the command', () => {
  it('promote replaces a generated entry with --replace and not without it', async () => {
    const target = join(dir, 'cards', 'quick-study.json');
    const before = await readJson(target);
    const revised = { ...(before as Record<string, unknown>), name: 'Quick Study Revised' };
    await writeJson(join(dir, '_candidates', 'cards', 'quick-study.json'), revised);

    const refused = await cli(['promote', '--entity', 'card', 'quick-study']);
    expect(refused.code).toBe(1);
    expect(await readJson(target)).toEqual(before);

    const replaced = await cli(['promote', '--entity', 'card', 'quick-study', '--replace']);
    expect(replaced.code).toBe(0);
    expect(replaced.out).toEqual(['promoted card quick-study (replaced the generated entry)']);
    expect(await readJson(target)).toMatchObject({ name: 'Quick Study Revised' });
  });

  it('a --brief of 400 characters is sent to the model', async () => {
    const brief = 'b'.repeat(400);
    const run = await cli([...GENERATE, '--brief', brief], [one()]);
    expect(run.code).toBe(0);
    expect(JSON.stringify(run.requests[0]?.body['messages'])).toContain(`<brief>${brief}</brief>`);
  });

  it('a --brief of 401 characters is bad usage: exit 2 and no call', async () => {
    const long = await cli([...GENERATE, '--brief', 'b'.repeat(401)], [one()]);
    expect(long.code).toBe(2);
    expect(long.requests).toHaveLength(0);
  });

  it('stats on a catalogue with no run says so and exits 0', async () => {
    const run = await cli(['stats']);
    expect(run.code).toBe(0);
    expect(run.out).toEqual(['No reports yet.']);
  });
});

describe('a pending candidate that waits to replace an entry', () => {
  it('is left out of the merge, so generate still runs', async () => {
    const current = (await readJson(join(dir, 'cards', 'quick-study.json'))) as Record<string, unknown>;
    await writeJson(join(dir, '_candidates', 'cards', 'quick-study.json'), { ...current, name: 'Quick Study Revised' });
    const run = await cli(GENERATE, [one()]);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.out).toContain('  accepted moss-crawler');
  });
});

describe('the default cap of one US dollar per process', () => {
  // Two runs on one model. Spend that reaches the cap blocks the next call. Output is US$10 per
  // million tokens, so 100,000 of them are exactly US$1.
  async function twoRuns(firstOutputTokens: number) {
    const api = fakeAnthropic([message({ candidates: [unit('moss-crawler', 'Moss Crawler')] }, { input_tokens: 0, output_tokens: firstOutputTokens }), message({ candidates: [unit('bark-sprite', 'Bark Sprite')] })]);
    const model = createForgeModel({ apiKey: 'sk-ant-test-not-a-key', fetch: api.fetch, clock: { now: () => NOW, monotonicMs: () => 0 }, log: () => {} });
    const deps = { gateway: model.gateway, now: () => NOW };
    await generate({ dir, entity: 'card', count: 1 }, deps);
    const second = await generate({ dir, entity: 'card', count: 1 }, deps).then(
      (report) => report.accepted,
      (error: unknown) => (error as { code?: string }).code,
    );
    return { second, calls: api.requests.length };
  }

  it('refuses the second call once the first one has spent US$1', async () => {
    expect(await twoRuns(100_000)).toEqual({ second: 'cap_monthly_global', calls: 1 });
  });

  it('allows it after US$0.99', async () => {
    expect(await twoRuns(99_000)).toEqual({ second: ['bark-sprite'], calls: 2 });
  });
});
