// @vitest-environment jsdom
//
// The page against the real index.html: browser shortcuts left alone, a run file that states no
// hash, a late failed read, bars scaled to the plot and the random seed of the browser entry.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountApp, type App } from '../src/app.ts';
import { histogramSvg, HEIGHT } from '../src/histogram.ts';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '../index.html'), 'utf8');

function page(): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceWith(document.importNode(parsed.body, true));
}

function mount(): App {
  page();
  return mountApp(document, {
    batch: { start: () => () => undefined },
    objectUrl: () => 'blob:test/1',
    revokeUrl: () => undefined,
    randomSeed: () => 'random-7',
    now: () => 0,
  });
}

const $ = <T extends Element = HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};
const text = (selector: string): string => $(selector).textContent ?? '';

function choose(file: File): void {
  const input = $<HTMLInputElement>('#import-file');
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change'));
}

const record = JSON.stringify({ format: 'dsim-run/1', rulesetVersion: 'dice-1', seed: 'lab-1', inputs: [{ kind: 'roll', dice: 3 }] });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('keyboard shortcuts', () => {
  it.each(['ctrlKey', 'metaKey', 'altKey'])('leave a key with %s to the browser', (modifier) => {
    const app = mount();
    $<HTMLInputElement>('#seed').value = 'lab-1';
    $<HTMLFormElement>('#seed-form').requestSubmit();
    const event = new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true, [modifier]: true });
    $('#panel-play').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(app.session()?.inputs).toEqual([]);
  });
});

describe('importing a run file', () => {
  it('says a hash is not stated, instead of calling it wrong', async () => {
    mount();
    choose(new File([record], 'bare.json'));
    await vi.waitFor(() => expect(text('#import-result')).toContain('Final state hash'));
    const lines = [...document.querySelectorAll('#import-result li')];
    expect(lines.map((li) => li.className)).toEqual(['', '']);
    for (const li of lines) expect(li.textContent).toContain('the file states none; ');
  });

  it('an older read that fails late does not replace the newer result', async () => {
    mount();
    let fail: (reason: unknown) => void = () => undefined;
    const slow = new File([record], 'slow.json');
    vi.spyOn(slow, 'text').mockReturnValue(new Promise<string>((_resolve, reject) => (fail = reject)));
    choose(slow);
    choose(new File([record], 'fast.json'));
    await vi.waitFor(() => expect(text('#import-result')).toContain('fast.json: seed "lab-1"'));
    fail(new Error('gone'));
    await new Promise((r) => setTimeout(r, 0));
    expect(text('#import-result')).toContain('fast.json: seed "lab-1"');
  });
});

describe('the histogram', () => {
  it('scales every bar to the tallest, inside the plot', () => {
    const svg = histogramSvg(document, { start: 0, width: 20, counts: [500, 1000, 250] }, 'Final score', 'h');
    const [half, full, quarter] = [...svg.querySelectorAll('.bars rect')].map((r) => Number(r.getAttribute('height')));
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThan(HEIGHT);
    expect(half).toBeCloseTo((full ?? 0) / 2, 1);
    expect(quarter).toBeCloseTo((full ?? 0) / 4, 1);
  });
});

describe('main.ts', () => {
  it('"Random seed" gives another seed each time', async () => {
    page();
    Object.assign(globalThis, { __REPLAY_LAB_DEV__: true });

    await import('../src/main.ts');
    const seed = (): string => {
      $<HTMLButtonElement>('#random-seed').click();
      return $<HTMLInputElement>('#seed').value;
    };
    const first = seed();
    expect(first).toMatch(/^seed-[0-9a-z]{2,}$/u);
    expect(seed()).not.toBe(first);
  });
});
