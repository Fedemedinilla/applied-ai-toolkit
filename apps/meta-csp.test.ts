// GitHub Pages sends no response headers, so the apps it publishes carry their Content-Security-Policy
// in a <meta> tag that the build writes (meta-csp.ts). csp-build-guard reads that tag in the built
// pages (`csp.from: "meta"`) and compares it with the policy each config expects, in CI (guard:apps).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { metaCsp, metaCspTag } from './meta-csp.ts';
import { PAGES_APPS } from './pages.ts';

const POLICY = "default-src 'self'; script-src 'self'; object-src 'none'";

describe('metaCspTag', () => {
  it('writes an http-equiv meta tag with the policy as its content', () => {
    expect(metaCspTag(POLICY)).toEqual({
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
      injectTo: 'head-prepend',
    });
  });

  it.each([
    ['frame-ancestors', "default-src 'self'; frame-ancestors 'none'"],
    ['report-uri', "default-src 'self'; report-uri /csp"],
    ['sandbox', "default-src 'self'; sandbox"],
  ])('refuses %s, which a browser ignores in a meta tag', (_, policy) => {
    expect(() => metaCspTag(policy)).toThrow(/ignores in a <meta>/);
  });

  it('refuses an empty policy', () => {
    expect(() => metaCspTag(' ; ')).toThrow(/empty/);
  });
});

describe('the plugin', () => {
  it('runs on the build only: the dev server injects its own scripts', () => {
    const plugin = metaCsp(POLICY);
    expect(plugin.apply).toBe('build');
    const hook = plugin.transformIndexHtml as { order: string; handler: (html: string) => unknown };
    // Last among the HTML hooks, so the tag stays first in <head> after every other plugin.
    expect(hook.order).toBe('post');
    expect(hook.handler('<html><head></head></html>')).toEqual([metaCspTag(POLICY)]);
  });
});

describe('the apps published on Pages', () => {
  it.each(PAGES_APPS)('%s builds its policy into a meta tag, and its guard reads it from there', (app) => {
    const vite = readFileSync(new URL(`./${app}/vite.config.ts`, import.meta.url), 'utf8');
    expect(vite).toMatch(/import \{ metaCsp \} from '\.\.\/meta-csp\.ts';/);
    expect(vite).toMatch(/metaCsp\(/);
    const guard = JSON.parse(readFileSync(new URL(`./${app}/csp-guard.config.json`, import.meta.url), 'utf8')) as { csp: { from: string } };
    expect(guard.csp).toEqual({ from: 'meta' });
  });
});
