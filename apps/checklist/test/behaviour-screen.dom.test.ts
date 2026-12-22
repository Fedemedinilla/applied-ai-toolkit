// @vitest-environment jsdom
//
// The page against the real index.html: a typed note reaches storage, a declined reset keeps the
// run, a closed run cannot be typed into, the before and after export and the phase filter.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type App } from '../src/app.ts';
import { ackPostChange, closeRun, postChangePending, type Run } from '../src/run.ts';
import { memoryStore, type Store } from '../src/storage.ts';
import { appDir, at, loadCatalogue, ok, runWith } from './helpers.ts';

const html = readFileSync(join(appDir, 'index.html'), 'utf8');
const catalogue = loadCatalogue();

interface Harness {
  app: App;
  downloads: { name: string; text: string }[];
  store: Store;
}

async function mount(store: Store = memoryStore(), confirm = true): Promise<Harness> {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceWith(document.importNode(parsed.body, true));
  const downloads: Harness['downloads'] = [];
  let minute = 0;
  const app = await startApp({
    doc: document,
    catalogue,
    store,
    now: () => at(minute++),
    download: (name, text) => downloads.push({ name, text }),
    confirm: () => confirm,
  });
  return { app, downloads, store };
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};

function choose(id: string, state: string): void {
  const select = $<HTMLSelectElement>(`#state-${id}`);
  select.value = state;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function typeEvidence(id: string, value: string): HTMLTextAreaElement {
  const box = $<HTMLTextAreaElement>(`#ev-${id}`);
  box.value = value;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  return box;
}

const storedEvidence = async (store: Store): Promise<string | undefined> => (await store.load()).run?.marks['EXT-02']?.evidence;

afterEach(() => {
  vi.useRealTimers();
});

describe('a typed evidence note reaches storage', () => {
  it('after a pause in typing', async () => {
    const { store } = await mount();
    vi.useFakeTimers();
    typeEvidence('EXT-02', 'generator tag shows 6.1');
    await vi.advanceTimersByTimeAsync(400);
    expect(await storedEvidence(store)).toBe('generator tag shows 6.1');
  });

  it('as soon as the box loses focus, with no pause', async () => {
    const { store } = await mount();
    vi.useFakeTimers();
    const box = typeEvidence('EXT-02', 'generator tag shows 6.1');
    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedEvidence(store)).toBe('generator tag shows 6.1');
  });
});

describe('the run is not lost or changed by accident', () => {
  it('a declined "new run" keeps the marks', async () => {
    const { app } = await mount(memoryStore(), false);
    choose('EXT-02', 'fail');
    $<HTMLButtonElement>('#reset-run').click();
    expect(app.run().marks['EXT-02']?.state).toBe('fail');
  });

  it('a closed run offers no box to type into and no tick to change', async () => {
    let run: Run = runWith(catalogue, 'wordpress');
    for (const row of postChangePending(catalogue, run)) run = ok(ackPostChange(catalogue, run, row.id, true, at(1)));
    const store = memoryStore();
    await store.save(ok(closeRun(catalogue, run, at(2))));
    await mount(store);
    for (const selector of ['#state-EXT-02', '#ev-EXT-02', '#site-name', '#platform', '#pre-change input', '#post-change input']) {
      expect($<HTMLInputElement>(selector).disabled, selector).toBe(true);
    }
  });
});

describe('exports and counts', () => {
  it('the before and after button downloads the before and after report', async () => {
    const { downloads } = await mount();
    choose('EXT-02', 'fail');
    $<HTMLButtonElement>('#record-baseline').click();
    $<HTMLButtonElement>('#export-before-after').click();
    expect(downloads[0]?.text).toContain('## Before and after');
    expect(downloads[0]?.text).toContain('## Change control');
  });

  it('the counts follow the phase filter', async () => {
    await mount();
    $<HTMLInputElement>('#authorized').click();
    const all = document.querySelectorAll('#items > li').length;
    const phase = $<HTMLSelectElement>('#filter-phase');
    phase.value = phase.options[1]?.value ?? '';
    phase.dispatchEvent(new Event('change', { bubbles: true }));
    const shown = document.querySelectorAll('#items > li').length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(all);
    expect($('#summary-scope').textContent).toContain(`: ${shown} applicable of ${shown} in this profile.`);
    expect($('#summary').textContent).toContain(`${shown} not marked yet`);
  });
});
