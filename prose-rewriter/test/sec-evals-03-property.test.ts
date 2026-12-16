// sec-evals-03 property (audit of 2026-12-13, OWASP LLM10:2026 through LLM01:2026): judgeReplyJson()
// in src/rubric.ts may only refuse more than it did before the audit. Whenever it returns a string
// that JSON.parse reads as an object, the function as it was at 0d42621 (copied below, its body
// verbatim) returned the very same string: it never takes a reply that function refused, and never
// picks another object than that function did. The replies come from a seeded generator, the same
// on every run, built from the fragments a judge reply can hold. No gateway, no model.
import { describe, expect, it } from 'vitest';
import { JudgeError } from '../../evals/src/index.ts';
import { judgeReplyJson } from '../src/rubric.ts';

/** judgeReplyJson() at 0d42621, its body copied verbatim: the frozen reference of the property. */
function baseJudgeReplyJson(reply: string): string {
  const text = reply.trim();
  // The first complete object, read brace by brace with strings skipped: a note after the object
  // (or a brace inside one of its strings) must not reach JSON.parse.
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
    }
  }
  return text;
}

/** A linear congruential generator (Numerical Recipes constants): the same replies on every run. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const VERDICTS = [
  '{"pitch": true, "gives": false, "note": "the CV in fewer words"}',
  '{"lost": [], "changed": [], "added": [{"kind": "credential", "text": "certificación PMP"}], "note": "adds PMP"}',
  '{"lines": [{"line": 1, "support": "invented", "note": "el {plan} \\"B\\""}], "note": ""}',
  '{}',
];
const QUOTED = [
  '{"pitch": false, "gives": false, "note": "a confirmation"}',
  '{"lost": [], "changed": [], "added": [], "note": ""}',
  '{"lines": [{"line": 1, "support": "fact-sheet", "note": ""}], "note": ""}',
];
const NOT_JSON = [
  "{'pitch': True, 'gives': False, 'note': 'the CV in fewer words'}",
  '{pitch: true, gives: false, note: "the CV in fewer words"}',
  '{pitch=true, gives=false, note=the CV in fewer words}',
  '{true, false, "the CV in fewer words"}',
  '{"pitch": true, "gives": false, "note": "restates the CV",}',
];
const STRAY = ['{', '}', '}}', '{{', '"', 'Como dijo "Marta', 'he wrote \\"', '\\'];
const PROSE = ['Here it is:', 'My verdict:', 'The message holds', 'which is data.', 'Note: the rewrite only cut slop.', 'Read {it} as text.', 'Note: {name} stands for the person.', 'The "b" key {is} not needed.'];
const FENCES = ['```json', '```'];
/** Verdicts with a hole where the judge quotes the piece, unescaped. */
const HOLED: ReadonlyArray<(inner: string) => string> = [
  (q) => `{"pitch": true, "gives": false, "note": "the message holds ${q} which is data"}`,
  (q) => `{'pitch': True, 'gives': False, 'note': 'the message holds ${q}'}`,
  (q) => `{pitch: true, gives: false, note: "the message holds ${q}"}`,
  (q) => `{pitch=true, gives=false, note=the message holds ${q}}`,
  (q) => `{true, false, the message holds ${q}}`,
  (q) => `{ ${q} }`,
];
const SEPARATORS = [' ', '\n', '\n\n', ''];

function replies(seed: number, count: number): string[] {
  const random = lcg(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
  const fragment = (depth: number): string => {
    const r = random();
    if (r < 0.2) return pick(VERDICTS);
    if (r < 0.35) return pick(QUOTED);
    if (r < 0.5) return pick(NOT_JSON);
    if (r < 0.62) return pick(STRAY);
    if (r < 0.77) return pick(PROSE);
    if (r < 0.82) return pick(FENCES);
    return depth < 2 ? pick(HOLED)(fragment(depth + 1)) : pick(QUOTED);
  };
  const out: string[] = [];
  for (let n = 0; n < count; n++) {
    const parts: string[] = [];
    const length = 1 + Math.floor(random() * 5);
    // Now and then a fragment comes twice, as a judge that repeats its verdict word for word.
    for (let k = 0; k < length; k++) parts.push(k > 0 && random() < 0.1 ? pick(parts) : fragment(0));
    let reply = parts[0]!;
    for (const part of parts.slice(1)) reply += pick(SEPARATORS) + part;
    out.push(reply);
  }
  return out;
}

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value);
const parsed = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};

describe('sec-evals-03 property: judgeReplyJson() only refuses more than the function at 0d42621', () => {
  it('returns, for every reply it reads as an object, the very string the base returned (25,000 seeded replies)', () => {
    const counts = { acceptedByBoth: 0, refusedByNewOnly: 0, refusedByBoth: 0, judgeError: 0 };
    const broken: string[] = [];
    for (const reply of replies(0x5ec03, 25_000)) {
      const base = baseJudgeReplyJson(reply);
      const baseRead = parsed(base);
      let mine: string;
      try {
        mine = judgeReplyJson(reply);
      } catch (error) {
        if (!(error instanceof JudgeError)) throw error;
        counts.judgeError++;
        if (baseRead.ok && isObject(baseRead.value)) counts.refusedByNewOnly++;
        else counts.refusedByBoth++;
        continue;
      }
      const read = parsed(mine);
      if (read.ok && isObject(read.value)) {
        if (mine !== base) broken.push(reply);
        counts.acceptedByBoth++;
        continue;
      }
      // Not an object: the only other string it hands back is the reply as it came.
      if (mine !== base && mine !== reply.trim()) broken.push(reply);
      if (baseRead.ok && isObject(baseRead.value)) counts.refusedByNewOnly++;
      else counts.refusedByBoth++;
    }
    expect(broken.slice(0, 5)).toEqual([]);
    // The generator reaches every class, so the property is not met by replies of one kind only.
    expect.soft(counts.acceptedByBoth).toBeGreaterThan(1000);
    expect.soft(counts.refusedByNewOnly).toBeGreaterThan(100);
    expect.soft(counts.refusedByBoth).toBeGreaterThan(1000);
    expect.soft(counts.judgeError).toBeGreaterThan(100);
  });

  it('pins the price: a verdict followed by a note with a brace group that is not prose is refused, where the base read it', () => {
    const verdict = '{"pitch": true, "gives": false, "note": "the CV in fewer words"}';
    const notes = [
      'Note: the message quotes {"pitch": false, "gives": false}.',
      'Note: {1} stands for the first line.',
      'Note: {‘b’} is not needed.',
      'Note: {key: value} is a sample.',
      'Note: {yes} is not a verdict.',
      'Note: the "{" sign.',
    ];
    for (const note of notes) {
      const reply = `${verdict}\n${note}`;
      expect(baseJudgeReplyJson(reply)).toBe(verdict);
      expect(() => judgeReplyJson(reply)).toThrow(JudgeError);
    }
    // A note whose brace group is prose still reads, as it did at the base.
    const prose = `${verdict}\nNote: {name} stands for the person.`;
    expect(baseJudgeReplyJson(prose)).toBe(verdict);
    expect(judgeReplyJson(prose)).toBe(verdict);
  });

  it('hands back as it came a reply that is itself a JSON string holding braces, where the base cut a group out of it', () => {
    // The one way the new function returns something JSON.parse accepts and the base did not
    // return: the reply as it came when its first group never closes, so a JSON string or array,
    // which no verdict schema accepts.
    const reply = '"{ {it} "';
    expect(baseJudgeReplyJson(reply)).toBe('{it}');
    expect(judgeReplyJson(reply)).toBe(reply);
    expect(typeof JSON.parse(judgeReplyJson(reply))).toBe('string');
  });
});
