/**
 * Check 3. The value of each named environment variable must not appear in any file under --dir,
 * in plain form or in the encodings a bundler or a serializer produces. Compressed copies (.gz,
 * .br) are searched after decompression. Values are never printed, only variable names, and
 * hideSecrets() keeps them out of what the other checks print.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { listFiles } from '../site.ts';
import { type CheckResult, type Context, type Failure, plural } from '../types.ts';

/** The forms of a value worth searching for, each with a label for reports. */
export function needlesFor(value: string): Array<{ form: string; bytes: Buffer }> {
  const forms: Array<[string, string]> = [
    ['plain', value],
    ['JSON-escaped', JSON.stringify(value).slice(1, -1)],
    ['URL-encoded', encodeURIComponent(value)],
    ['base64', Buffer.from(value).toString('base64').replace(/=+$/, '')],
    ['base64url', Buffer.from(value).toString('base64url')],
  ];
  const seen = new Set<string>();
  return forms.filter(([, text]) => !seen.has(text) && seen.add(text)).map(([form, text]) => ({ form, bytes: Buffer.from(text) }));
}

/**
 * The base64 and base64url text of a value inside a larger encoded blob. Base64 writes 6 bits per
 * character, so the encoding of a value depends on where it starts in the blob (its byte offset
 * modulo 3), and the characters at each end mix in the neighbouring bytes. For each of the three
 * offsets this keeps only the characters made entirely of the value's own bits.
 */
export function embeddedBase64Needles(value: string): Array<{ form: string; bytes: Buffer }> {
  const bytes = Buffer.from(value);
  const out: Array<{ form: string; bytes: Buffer }> = [];
  for (const offset of [0, 1, 2]) {
    const shifted = Buffer.concat([Buffer.alloc(offset), bytes]);
    const start = Math.ceil((offset * 8) / 6);
    const end = Math.floor(((offset + bytes.length) * 8) / 6);
    for (const form of ['base64', 'base64url'] as const) out.push({ form, bytes: Buffer.from(shifted.toString(form).slice(start, end)) });
  }
  const seen = new Set<string>();
  return out.filter(({ bytes: b }) => b.length > 0 && !seen.has(b.toString()) && seen.add(b.toString()));
}

function allNeedles(value: string): Array<{ form: string; bytes: Buffer }> {
  const standalone = needlesFor(value);
  return [...standalone, ...embeddedBase64Needles(value).filter((n) => !standalone.some((m) => m.bytes.equals(n.bytes)))];
}

/**
 * Replaces each value this check searches for with <NAME> in the text of a result. The other checks
 * quote script URLs, policy sources, header values and file names, and one of those may be where a
 * value leaked. The policy parser cuts its text at semicolons, commas and spaces and lowercases the
 * names of directives, so each piece of minLength or more is replaced too, in any case.
 */
export function hideSecrets({ config, env }: Pick<Context, 'config' | 'env'>): (result: CheckResult) => CheckResult {
  const { env: names, minLength } = config.secrets ?? { env: [], minLength: 0 };
  const withPieces = (text: string) => [text, ...text.split(/[;,\s]+/).filter((piece) => piece !== text && piece !== '' && piece.length >= minLength)];
  const needles = names
    .flatMap((name) => ((env[name] ?? '').length < minLength ? [] : allNeedles(env[name] ?? '').flatMap(({ bytes }) => withPieces(bytes.toString()).map((text) => ({ name, text })))))
    // The longest first, so a value that contains another one is hidden whole.
    .sort((a, b) => b.text.length - a.text.length)
    .map(({ name, text }) => ({ name, re: new RegExp(text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'gi') }));
  if (needles.length === 0) return (result) => result;
  const hide = (text: string) => needles.reduce((t, n) => t.replace(n.re, () => `<${n.name}>`), text);
  return (result) => ({
    ...result,
    summary: hide(result.summary),
    failures: result.failures.map((f) => ({ ...f, message: hide(f.message), ...(f.file === undefined ? {} : { file: hide(f.file) }) })),
    ...(result.details === undefined ? {} : { details: JSON.parse(JSON.stringify(result.details), (_key, v) => (typeof v === 'string' ? hide(v) : v)) as unknown }),
  });
}

function contentsOf(path: string): Buffer[] {
  const raw = readFileSync(path);
  const out = [raw];
  try {
    if (path.endsWith('.gz')) out.push(gunzipSync(raw));
    else if (path.endsWith('.br')) out.push(brotliDecompressSync(raw));
  } catch {
    // Not actually compressed: the raw bytes were searched.
  }
  return out;
}

export function checkSecrets(ctx: Context): CheckResult {
  const config = ctx.config.secrets;
  if (config === undefined) return { id: 'secrets', status: 'skip', summary: 'no secrets in the config', failures: [] };
  const failures: Failure[] = [];
  const skipped: string[] = [];
  const searched: Array<{ name: string; needles: Array<{ form: string; bytes: Buffer }> }> = [];
  for (const name of config.env) {
    const value = ctx.env[name] ?? '';
    if (value.length < config.minLength) {
      const why = value ? `is shorter than ${config.minLength} characters` : 'is not set';
      if (config.missing === 'fail') failures.push({ message: `${name} ${why}: run the guard with the environment the build used` });
      else skipped.push(`${name} (${why})`);
      continue;
    }
    searched.push({ name, needles: allNeedles(value) });
  }
  const files = listFiles(ctx.site.dir);
  for (const file of files) {
    const contents = contentsOf(join(ctx.site.dir, file));
    for (const { name, needles } of searched) {
      const hit = needles.find(({ bytes }) => contents.some((c) => c.includes(bytes)));
      if (hit) failures.push({ message: `the value of ${name} is in ${file}${hit.form === 'plain' ? '' : ` (${hit.form})`}`, file });
    }
  }
  const names = searched.map((s) => s.name).join(', ') || 'none';
  const note = skipped.length ? `; skipped ${skipped.join(', ')}` : '';
  return {
    id: 'secrets',
    status: failures.length ? 'fail' : searched.length ? 'pass' : 'skip',
    summary: failures.length
      ? `${plural(failures.length, 'problem')} in ${plural(files.length, 'file')}${note}`
      : `${plural(files.length, 'file')} searched, no value of ${names}${note}`,
    failures,
  };
}
