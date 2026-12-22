// @vitest-environment jsdom
//
// The page against the real index.html: the download never carries an order or a logo the form no
// longer shows, failures end with a message, and the browser entry wires the date, the delay and
// the sample logo.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName, PDFStream } from 'pdf-lib';
import { mountApp, type App, type AppDeps } from '../src/app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '../index.html'), 'utf8');
const logo = new Uint8Array(readFileSync(join(here, '../public/logo-ejemplo.png')));

const mounted: App[] = [];
afterEach(() => {
  for (const app of mounted.splice(0)) app.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function page(): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceWith(document.importNode(parsed.body, true));
}

function mount(overrides: Partial<AppDeps> = {}) {
  page();
  const blobs = new Map<string, Blob>();
  const revoked: string[] = [];
  let n = 0;
  const app = mountApp(document, {
    createUrl: (blob) => {
      const url = `blob:test/${++n}`;
      blobs.set(url, blob);
      return url;
    },
    revokeUrl: (url) => revoked.push(url),
    loadSampleLogo: async () => logo,
    readFile: async (file) => new Uint8Array(await file.arrayBuffer()),
    today: () => '2026-11-04',
    debounceMs: 5,
    ...overrides,
  });
  mounted.push(app);
  return { app, blobs, revoked };
}

const $ = <T extends Element = HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};
const linked = (): boolean => $('#download').hasAttribute('href');

function type(selector: string, value: string): void {
  const el = $<HTMLInputElement>(selector);
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function choose(value: 'none' | 'file'): void {
  const radio = $<HTMLInputElement>(`input[name="logo"][value="${value}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

function pick(file: File): void {
  const input = $<HTMLInputElement>('#logo-file');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function hasImage(blobs: Map<string, Blob>): Promise<boolean> {
  const blob = blobs.get($('#download').getAttribute('href') ?? '');
  if (!blob) throw new Error('no PDF behind the link');
  const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
  return pdf.context.enumerateIndirectObjects().some(([, o]) => {
    const dict = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null;
    return dict?.get(PDFName.of('Subtype')) === PDFName.of('Image');
  });
}

describe('the download follows the form', () => {
  it('removing a product drops the link and builds the order without it', async () => {
    const h = mount();
    await h.app.settled();
    $<HTMLButtonElement>('#items li button.remove').click();
    expect(linked()).toBe(false);
    await h.app.settled();
    expect($('#download').getAttribute('href')).toBe('blob:test/2');
  });

  it('picking a logo file drops the link while the file is read', async () => {
    const h = mount({ readFile: () => new Promise(() => undefined) });
    await h.app.settled();
    choose('file');
    await h.app.settled();
    expect(linked()).toBe(true);
    pick(new File([logo], 'a.png'));
    expect(linked()).toBe(false);
  });

  it('"no logo" prints none, also after a file was uploaded', async () => {
    const h = mount();
    await h.app.settled();
    choose('file');
    pick(new File([logo], 'a.png'));
    await vi.waitFor(async () => expect(await hasImage(h.blobs)).toBe(true), { timeout: 10_000 });
    choose('none');
    await h.app.settled();
    expect(await hasImage(h.blobs)).toBe(false);
  });

  it('destroy() revokes the URL of the PDF on screen', async () => {
    const h = mount();
    await h.app.settled();
    h.app.destroy();
    expect(h.revoked).toEqual(['blob:test/1']);
  });

  it('the live region stays as it was when only the size of the file changes', async () => {
    const h = mount();
    await h.app.settled();
    const said = $('#announce').textContent;
    const shown = $('#status').textContent;
    type('#notes', 'Una nota bastante más larga sobre la entrega de las macetas en el portón lateral. '.repeat(4));
    await h.app.settled();
    expect($('#status').textContent).not.toBe(shown);
    expect($('#announce').textContent).toBe(said);
  });
});

describe('failures end with a message', () => {
  it('a total over the maximum is shown next to the shipping cost', async () => {
    const h = mount();
    await h.app.settled();
    type('#shipping', '99.999.999.999,99');
    await h.app.settled();
    expect($('#shipping').getAttribute('aria-invalid')).toBe('true');
    expect($('#shipping-error').textContent).toBe('El total del remito es demasiado grande.');
  });

  it('a build that throws says so instead of staying on "Actualizando"', async () => {
    const h = mount({
      createUrl: () => {
        throw new Error('no blob URLs here');
      },
    });
    await h.app.settled();
    expect($('#status').textContent).toBe('No se pudo generar el PDF en este navegador.');
    expect(linked()).toBe(false);
  });
});

describe('main.ts', () => {
  it('dates the order in the local calendar, says a missing sample logo and waits 400 ms', async () => {
    page();
    // 4 November 20:00 UTC is already the 5th fourteen hours east of it.
    vi.stubEnv('TZ', 'Pacific/Kiritimati');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-11-04T20:00:00Z'));
    vi.stubGlobal('fetch', async () => new Response('<h1>404</h1>', { status: 404 }));
    let built = 0;
    Object.assign(URL, { createObjectURL: () => `blob:main/${++built}`, revokeObjectURL: () => undefined });

    await import('../src/main.ts');
    await vi.waitFor(() => expect(linked()).toBe(true));

    expect($<HTMLInputElement>('#issued-on').value).toBe('2026-11-05');
    expect($('#notice-list').textContent).toBe('No se pudo cargar el logo de ejemplo; el PDF salió sin logo.');

    type('#customer-name', 'Otro Jardín');
    await vi.advanceTimersByTimeAsync(399);
    expect([built, linked()]).toEqual([1, false]);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(linked()).toBe(true));
    expect(built).toBe(2);
  });
});
