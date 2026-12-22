// The limits of a batch at both ends, the 3 second network limit and the service worker's wiring,
// which keeps the previous build's files for a tab that is still on it. No network.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkRequest } from '../src/batch-protocol.ts';
import { networkFirst } from '../src/sw-core.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the batch limits', () => {
  it.each([
    [{ runs: 1, dice: 1, seedPrefix: 'p' }],
    [{ runs: 10_000, dice: 5, seedPrefix: 'p'.repeat(64) }],
  ])('takes %j', (request) => {
    expect(checkRequest(request)).toEqual(request);
  });

  it.each([0, 2.5])('refuses %j dice', (dice) => {
    expect(checkRequest({ runs: 10, dice, seedPrefix: 'p' })).toBe('dice must be a whole number from 1 to 5');
  });
});

describe('a dead connection', () => {
  it('is waited for 3 seconds', async () => {
    const waited: number[] = [];
    const cached = new Response('cached');
    await networkFirst(
      new Request('https://lab.test/index.html'),
      {
        fetch: () => new Promise(() => undefined),
        cache: async () => ({ match: async () => cached.clone(), put: async () => undefined }),
        sleep: async (ms) => void waited.push(ms),
      },
      { navigation: false, fallback: 'https://lab.test/index.html' },
    );
    expect(waited).toEqual([3000]);
  });
});

describe('the service worker (sw.ts)', () => {
  it('precaches past the HTTP cache, keeps one older build and serves its files', async () => {
    const SCOPE = 'https://lab.test/replay-lab/';
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    const added: Request[] = [];
    const deleted: string[] = [];
    const stores = new Map<string, Map<string, Response>>();
    const open = async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        addAll: async (requests: Request[]) => void added.push(...requests),
        match: async (request: { url: string }) => store.get(request.url)?.clone(),
        put: async (request: { url: string }, response: Response) => void store.set(request.url, response),
      };
    };
    const fetched: string[] = [];
    vi.stubGlobal('__REPLAY_LAB_PRECACHE__', ['index.html', 'assets/app-2.js']);
    vi.stubGlobal('__REPLAY_LAB_VERSION__', 'v3');
    vi.stubGlobal('self', {
      registration: { scope: SCOPE },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
      addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => void listeners.set(type, listener),
    });
    vi.stubGlobal('caches', {
      open,
      has: async (name: string) => stores.has(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => {
        deleted.push(name);
        return stores.delete(name);
      },
    });
    vi.stubGlobal('fetch', async (request: { url: string }) => {
      fetched.push(request.url);
      return new Response('net');
    });

    await open('replay-lab-v1');
    await open('replay-lab-v2');
    stores.get('replay-lab-v2')?.set(`${SCOPE}assets/worker-old.js`, new Response('old build'));
    await open('caja-other-app');

    await import('../src/sw.ts');
    const run = async (type: string): Promise<void> => {
      let done: Promise<unknown> = Promise.resolve();
      listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    };
    await run('install');
    expect(added.map((r) => [r.url, r.cache])).toEqual([
      [`${SCOPE}index.html`, 'reload'],
      [`${SCOPE}assets/app-2.js`, 'reload'],
    ]);
    await run('activate');
    expect(deleted).toEqual(['replay-lab-v1']);

    const request = async (path: string, method = 'GET'): Promise<string | null> => {
      let answer: Promise<Response> | null = null;
      listeners.get('fetch')?.({ request: { url: `${SCOPE}${path}`, method, mode: 'cors' }, respondWith: (r: Promise<Response>) => (answer = r) });
      return answer === null ? null : (await (answer as Promise<Response>)).text();
    };
    expect(await request('assets/worker-old.js', 'POST')).toBeNull();
    expect(await request('assets/worker-old.js')).toBe('old build');
    expect(fetched).toEqual([]);
  });
});
