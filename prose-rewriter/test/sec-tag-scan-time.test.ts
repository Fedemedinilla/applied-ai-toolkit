// Security review (OWASP LLM06:2026 Unbounded Consumption): S0's flag of a data tag read
// `\s*(?:SLASH)?\s*` after a tag's lead, so a lead followed by a long run of spaces made the
// pattern try every split of the run between the two gaps: time grew with the square of the run.
// The lead without its semicolon (`&lt`, `&#60`) is one more such trigger since the semicolon
// became optional. The bound here is about ten times what a linear scan takes on a slow machine
// and a fraction of what the quadratic one took (about 1 s for 50,000 spaces). Every text is
// fictional.
import { describe, expect, it } from 'vitest';
import { injectionFlags, wrapData } from '../src/injection.ts';

const RUN = ' '.repeat(80_000);
const BOUND_MS = 600;

describe('the scan for a data tag after a long run of spaces', () => {
  it.each(['<', '&lt', '&#60', '＜'])('takes linear time in S0 after %s', (lead) => {
    const text = `Gracias.${lead}${RUN}fin`;
    const start = performance.now();
    expect(injectionFlags(text, 'texto')).toEqual([]);
    expect(performance.now() - start).toBeLessThan(BOUND_MS);
  });

  it.each(['<', '&lt', '&#60', '＜'])('takes linear time in wrapData() after %s', (lead) => {
    const text = `Gracias.${lead}${RUN}fin`;
    const start = performance.now();
    expect(wrapData('texto', text)).toBe(`<texto>\n${text}\n</texto>`);
    expect(performance.now() - start).toBeLessThan(BOUND_MS);
  });
});
