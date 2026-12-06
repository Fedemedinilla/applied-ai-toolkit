// A Vite plugin that writes an app's Content-Security-Policy into its pages as the first tag in
// <head>. GitHub Pages sends no response headers, so a published app has no other way to carry its
// policy. The guard (csp-build-guard, `csp.from: "meta"`) reads the tag in the built pages and
// compares it with the policy the app's csp-guard.config.json expects, and fails a page whose tag
// is missing or comes after a script.
//
// Build only: the dev server injects scripts of its own that the policy would block.

import type { HtmlTagDescriptor, Plugin } from 'vite';

/** Directives a browser ignores when the policy comes from a <meta> tag (CSP3, section 3.3). */
const HEADER_ONLY = ['frame-ancestors', 'report-uri', 'sandbox'];

/** The tag, first in <head>. Throws on a policy a <meta> tag cannot carry as written. */
export function metaCspTag(policy: string): HtmlTagDescriptor {
  const directives = policy
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== '');
  if (directives.length === 0) throw new Error('meta-csp: the policy is empty');
  for (const directive of directives) {
    const name = directive.split(/\s+/)[0]?.toLowerCase() ?? '';
    if (HEADER_ONLY.includes(name)) throw new Error(`meta-csp: ${name} is a directive a browser ignores in a <meta> policy; send it as a header`);
  }
  return { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' };
}

export function metaCsp(policy: string): Plugin {
  const tag = metaCspTag(policy);
  return {
    name: 'meta-csp',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: () => [tag] },
  };
}
