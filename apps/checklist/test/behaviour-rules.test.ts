// The rules and reports at the places the README promises them: a closed run, Fixed, the guard of a
// stored run, an import with nothing behind it, the Markdown reports and the service worker. All
// data is fictional and nothing goes to the network.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { md, incidentMarkdown, reportMarkdown } from '../src/report.ts';
import {
  ackPostChange,
  ackPreChange,
  closeRun,
  parseRun,
  postChangePending,
  recordBaseline,
  serialiseRun,
  setSite,
  setState,
  type Run,
} from '../src/run.ts';
import { importSiteCheck } from '../src/sitecheck-import.ts';
import { scopePrefix } from '../src/sw-core.ts';
import { at, loadCatalogue, ok, runWith } from './helpers.ts';

const catalogue = loadCatalogue();

const base = (): Run => runWith(catalogue, 'wordpress', ['own-mail']);
const ackPre = (run: Run): Run => catalogue.preChange.reduce((r, row) => ok(ackPreChange(catalogue, r, row.id, true, at(2))), run);

describe('a closed run', () => {
  it('refuses a pre-change tick, "before" and a new site name', () => {
    let run = base();
    for (const row of postChangePending(catalogue, run)) run = ok(ackPostChange(catalogue, run, row.id, true, at(1)));
    run = ok(closeRun(catalogue, run, at(2)));
    const refused = { ok: false, reason: 'run_closed' };
    expect(ackPreChange(catalogue, run, catalogue.preChange[0]?.id ?? '', true, at(3))).toEqual(refused);
    expect(recordBaseline(run, at(3))).toEqual(refused);
    expect(setSite(run, { name: 'Other', url: '' })).toEqual(refused);
  });
});

describe('Fixed', () => {
  it('is refused when "before" recorded the check as passing', () => {
    let run = ok(setState(catalogue, base(), 'EXT-05', 'pass', at(1)));
    run = ackPre(ok(recordBaseline(run, at(1))));
    expect(setState(catalogue, run, 'EXT-05', 'fixed', at(3))).toEqual({ ok: false, reason: 'not_failed' });
  });
});

describe('the guard of a loaded run', () => {
  const stored = (): Record<string, unknown> => {
    const run = ok(recordBaseline(ok(setState(catalogue, base(), 'EXT-05', 'fail', at(1))), at(2)));
    return JSON.parse(serialiseRun(run)) as Record<string, unknown>;
  };

  it('accepts the run it is about to be fed broken copies of', () => {
    expect(parseRun(JSON.stringify(stored())).ok).toBe(true);
  });

  it.each([
    // "false" is truthy: the authorized checks would open without a written authorization.
    ['an authorization that is text', (r: Record<string, unknown>) => (r['profile'] = { platform: 'wordpress', features: [], authorized: 'false' })],
    ['a "before" state that is no state', (r: Record<string, unknown>) => ((r['baseline'] as Record<string, unknown>)['states'] = { 'EXT-05': 'constructor' })],
    ['an import count that is not a number', (r: Record<string, unknown>) => (r['imports'] = [{ source: 'site-check', domain: 'x.test', runDate: '2026-11-01', at: at(1).toISOString(), applied: '<img>', kept: 0 }])],
    ['an incident note that is not text', (r: Record<string, unknown>) => (r['incident'] = { snapshot: { at: at(1).toISOString(), note: 5 } })],
  ])('refuses %s', (_name, breakIt) => {
    const run = stored();
    breakIt(run);
    expect(parseRun(JSON.stringify(run))).toEqual({ ok: false, reason: 'not_a_run' });
  });
});

describe('an import', () => {
  const file = (...checks: object[]): string => JSON.stringify({ schema_version: 1, meta: { dominio: 'workshop.test', inicio_utc: '2026-10-20T12:00:00Z' }, checks });
  const load = (text: string) => {
    const result = importSiteCheck(catalogue, base(), text, at(1));
    if (!result.ok) throw new Error(result.reason);
    return result;
  };

  it('leaves out a second entry for one check and counts it as unreadable, so a failure stays', () => {
    const { run, summary } = load(file({ id: 'EXT-05', estado: 'FALLA' }, { id: 'EXT-05', estado: 'APROBADO', evidencia: ['dns.json'] }));
    expect(run.marks['EXT-05']?.state).toBe('fail');
    expect(summary).toMatchObject({ applied: ['EXT-05'], invalid: 1 });
  });

  it('gives a pass whose only evidence file name is blank no note', () => {
    const { run } = load(file({ id: 'EXT-05', estado: 'APROBADO', evidencia: ['   '] }));
    expect(run.marks['EXT-05']).toMatchObject({ state: 'pass', evidence: '' });
  });
});

describe('the Markdown reports', () => {
  it('escapes a backslash, so it cannot cancel the escape of what follows', () => {
    expect(md(String.raw`\<img src=x>`)).toBe(String.raw`\\\<img src=x\>`);
  });

  it('escapes the site name, the address and the imported domain', () => {
    const run: Run = {
      ...base(),
      site: { name: '<b>Workshop</b>', url: 'https://workshop.test/[x](y)' },
      imports: [{ source: 'site-check', domain: '<i>.test', runDate: '[d](e)', at: at(1).toISOString(), applied: 1, kept: 0 }],
    };
    const report = reportMarkdown(catalogue, run, 'check', at(5));
    expect(report).toContain(String.raw`# Site status: \<b\>Workshop\</b\>`);
    expect(report).toContain(String.raw`Site: https://workshop.test/\[x\](y).`);
    expect(report).toContain(String.raw`site-check run of \<i\>.test on \[d\](e):`);
    expect(incidentMarkdown(catalogue, run)).toContain(String.raw`# Incident timeline: \<b\>Workshop\</b\>`);
  });

  it('lists a check that failed "before" and is unmarked now among the changes', () => {
    let run = ok(recordBaseline(ok(setState(catalogue, base(), 'EXT-05', 'fail', at(1))), at(2)));
    run = ok(setState(catalogue, run, 'EXT-05', null, at(3)));
    const report = reportMarkdown(catalogue, run, 'before-after', at(5));
    const changed = report.slice(report.indexOf('## What changed'), report.indexOf('## What remains'));
    expect(changed).toContain('Fails to Not marked.');
  });

  it('does not claim change control when only the pre-change list is acknowledged', () => {
    const run = ackPre(ok(recordBaseline(base(), at(1))));
    const report = reportMarkdown(catalogue, run, 'before-after', at(5));
    expect(report).toContain('The pre-change list or the post-change matrix is not fully acknowledged');
    expect(report).not.toContain('Each change was made after the pre-change list');
  });
});

describe('the service worker (sw.ts)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('precaches past the HTTP cache, deletes only its own old caches and serves by strategy', async () => {
    const SCOPE = 'https://audit.test/checklist/';
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    const added: Request[] = [];
    const deleted: string[] = [];
    let names: string[] = [];
    const stored = new Map<string, Response>();
    const cache = {
      addAll: async (requests: Request[]) => void added.push(...requests),
      match: async (request: { url: string }) => stored.get(request.url)?.clone(),
      put: async () => undefined,
    };
    const fetched: string[] = [];
    vi.stubGlobal('__CHECKLIST_PRECACHE__', ['index.html', 'catalogue.json']);
    vi.stubGlobal('__CHECKLIST_VERSION__', 'v2');
    vi.stubGlobal('registration', { scope: SCOPE });
    vi.stubGlobal('skipWaiting', async () => undefined);
    vi.stubGlobal('clients', { claim: async () => undefined });
    vi.stubGlobal('addEventListener', (type: string, listener: (event: Record<string, unknown>) => void) => void listeners.set(type, listener));
    vi.stubGlobal('caches', { open: async () => cache, keys: async () => names, delete: async (name: string) => void deleted.push(name) });
    vi.stubGlobal('fetch', async (request: { url: string }) => {
      fetched.push(request.url);
      return new Response('net');
    });

    await import('../src/sw.ts');

    const run = async (type: string): Promise<void> => {
      let done: Promise<unknown> = Promise.resolve();
      listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    };
    await run('install');
    expect(added.map((r) => [r.url, r.cache])).toEqual([
      [`${SCOPE}index.html`, 'reload'],
      [`${SCOPE}catalogue.json`, 'reload'],
    ]);

    const old = `${scopePrefix(SCOPE)}v1`;
    names = [old, `${scopePrefix(SCOPE)}v2`, `${scopePrefix('https://audit.test/preview/')}v1`, 'another-app'];
    await run('activate');
    expect(deleted).toEqual([old]);

    const request = async (path: string, method = 'GET'): Promise<string | null> => {
      let answer: Promise<Response> | null = null;
      listeners.get('fetch')?.({ request: { url: `${SCOPE}${path}`, method, mode: 'cors' }, respondWith: (r: Promise<Response>) => (answer = r) });
      return answer === null ? null : (await (answer as Promise<Response>)).text();
    };
    stored.set(`${SCOPE}assets/app-1.js`, new Response('cached'));
    stored.set(`${SCOPE}catalogue.json`, new Response('cached'));
    expect(await request('assets/app-1.js', 'POST')).toBeNull();
    expect(await request('assets/app-1.js')).toBe('cached');
    expect(fetched).toEqual([]);
    expect(await request('catalogue.json')).toBe('net');
  });
});
