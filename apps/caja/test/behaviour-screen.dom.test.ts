// @vitest-environment jsdom
//
// What the owner sees, against the real index.html: the storage warnings, turning model mode off,
// a category question after a flip, stopping dictation and the CSV download of the browser entry.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountApp, type AppDeps } from '../src/app.ts';
import { BACKUP_PREFIX, STORAGE_KEY, type KeyValue } from '../src/storage.ts';
import type { Recognition } from '../src/speech.ts';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '../index.html'), 'utf8');

class MemoryStore implements KeyValue {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function page(): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceWith(document.importNode(parsed.body, true));
}

function mount(overrides: Partial<AppDeps> = {}): void {
  page();
  let n = 0;
  mountApp(document, {
    storage: new MemoryStore(),
    now: () => new Date(2026, 10, 4, 10, 30 + n),
    newId: () => `id-${++n}`,
    loadCorpus: async () => [],
    recognition: null,
    download: () => undefined,
    timeZone: () => 'America/Argentina/Buenos_Aires',
    ...overrides,
  });
}

const $ = <T extends Element = HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};
const has = (selector: string): boolean => document.querySelector(selector) !== null;
const click = (selector: string): void => $<HTMLButtonElement>(selector).click();
const rows = (): Element[] => [...document.querySelectorAll('#days .row')];

function type(sentence: string): void {
  $<HTMLInputElement>('#entry-input').value = sentence;
  $<HTMLFormElement>('#entry-form').requestSubmit();
}

function saveOne(sentence = 'pagué la luz 45 lucas'): void {
  type(sentence);
  click('[data-action="save"]');
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('storage on screen', () => {
  it('a clean start warns about nothing and shows today, empty, above earlier days', () => {
    const store = new MemoryStore();
    store.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { id: 'a', at: new Date(2026, 10, 2, 12).toISOString(), kind: 'income', amount: 500, category: 'Ventas', keyword: null, sentence: 'vendí 500', literal: '500', approximate: false },
      ]),
    );
    mount({ storage: store });
    expect($('#storage-warning').hidden).toBe(true);
    expect($('#days .day h3').textContent).toBe('Hoy');
    expect($('#days .day .empty').textContent).toBe('Todavía no anotaste nada.');
  });

  it('never writes over text it could not copy, even when a smaller write would fit', () => {
    const store = new MemoryStore();
    store.data.set(STORAGE_KEY, '{oops');
    // The quota refuses the copy of the whole book and would still take the new array.
    store.setItem = (key, value) => {
      if (key.startsWith(BACKUP_PREFIX)) throw new Error('QuotaExceededError');
      store.data.set(key, value);
    };
    mount({ storage: store });
    saveOne();
    expect(rows()).toHaveLength(1);
    expect(store.getItem(STORAGE_KEY)).toBe('{oops');
  });

  it('a write that fails tells the owner to export before closing', () => {
    const store = new MemoryStore();
    store.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    mount({ storage: store });
    expect($('#storage-warning').hidden).toBe(true);
    saveOne();
    expect($('#storage-warning').hidden).toBe(false);
    expect($('#storage-warning').textContent).toContain('Exportá el CSV antes de cerrar.');
  });
});

describe('model mode', () => {
  const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
  const reading = (over: object): Response =>
    json({ reading: { kind: 'expense', category: 'Servicios', dateStated: false, date: null, amount: 45000, reason: 'x', ...over } });

  /** Mounts with an endpoint whose answers the test releases by hand, and turns the switch on. */
  async function mountOn(): Promise<{ answer: (r: Response) => Promise<void> }> {
    let release: (r: Response) => void = () => undefined;
    mount({
      api: async (input) => (input === './api/health' ? json({ ok: true }) : new Promise<Response>((r) => (release = r))),
    });
    await vi.waitFor(() => expect($('#model-toggle').hidden).toBe(false));
    click('#model-mode');
    return {
      answer: async (r) => {
        release(r);
        await tick();
        await tick();
      },
    };
  }

  it('turning the switch off while it reads shows the offline card and drops the late answer', async () => {
    const { answer } = await mountOn();
    type('pagué la luz 45 lucas');
    click('#model-mode');
    expect(has('[data-action="save"]')).toBe(true);
    await answer(reading({}));
    expect(has('form[data-action="model-form"]')).toBe(false);
    expect(has('[data-action="save"]')).toBe(true);
  });

  it('turning the switch off with a card on screen goes back to the offline reading', async () => {
    const { answer } = await mountOn();
    type('pagué la luz 45 lucas');
    await answer(reading({}));
    expect(has('form[data-action="model-form"]')).toBe(true);
    click('#model-mode');
    expect(has('form[data-action="model-form"]')).toBe(false);
    expect(has('[data-action="save"]')).toBe(true);
  });

  it('a category picked for one side does not answer the question after a flip', async () => {
    const { answer } = await mountOn();
    type('harina 12 mil');
    await answer(reading({ kind: 'income', category: 'Materia prima', amount: 12000 }));
    $<HTMLSelectElement>('#m-category').value = 'Ventas';
    click('[data-action="model-flip"]');
    click('[data-action="model-save"]');
    expect($('#preview-error').textContent).toBe('Elegí una categoría.');
    expect(rows()).toEqual([]);
  });
});

describe('dictation', () => {
  function recognizer(start: () => void): { made: number; stopped: number; ctor: new () => Recognition } {
    const seen = { made: 0, stopped: 0 };
    class Fake implements Recognition {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      onresult: Recognition['onresult'] = null;
      onerror: Recognition['onerror'] = null;
      onend: Recognition['onend'] = null;
      constructor() {
        seen.made += 1;
      }
      start = start;
      stop(): void {
        seen.stopped += 1;
        this.onend?.();
      }
    }
    return Object.assign(seen, { ctor: Fake });
  }

  it('a second tap stops listening instead of starting another', () => {
    const fake = recognizer(() => undefined);
    mount({ recognition: fake.ctor });
    click('#dictate');
    click('#dictate');
    expect([fake.made, fake.stopped]).toEqual([1, 1]);
    expect($('#dictate').getAttribute('aria-pressed')).toBe('false');
  });

  it('a recognizer that cannot start leaves the button ready again', () => {
    const fake = recognizer(() => {
      throw new Error('InvalidStateError');
    });
    mount({ recognition: fake.ctor });
    click('#dictate');
    expect($('#dictate').getAttribute('aria-pressed')).toBe('false');
    expect($('#status').textContent).toBe('El dictado falló. Escribí la frase.');
  });
});

describe('main.ts', () => {
  it('"Exportar CSV" downloads the book as a file', async () => {
    page();
    Object.assign(globalThis, { __CAJA_DEV__: true });
    vi.stubGlobal('localStorage', new MemoryStore());
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const blobs: Blob[] = [];
    Object.assign(URL, { createObjectURL: (b: Blob) => (blobs.push(b), 'blob:caja'), revokeObjectURL: () => undefined });
    const clicked: Array<[string, string | null]> = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push([this.download, this.getAttribute('href')]);
    });

    await import('../src/main.ts');
    saveOne();
    click('#export');

    expect(clicked).toEqual([[expect.stringMatching(/^caja-\d{4}-\d{2}-\d{2}\.csv$/u), 'blob:caja']]);
    const text = await new Promise<string>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.readAsText(blobs[0] as Blob);
    });
    expect(text).toContain(',45000,Servicios,pagué la luz 45 lucas,');
  });
});
