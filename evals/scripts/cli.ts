/** Argument parsing and the API-key gate for the live scripts. */
import Anthropic, { type Middleware } from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { freshOutput } from '../src/files.ts';

/** Flags that take no value, so the next argument is not swallowed as one. */
const BOOLEAN_FLAGS = new Set(['--dump', '--allow-missing', '--json', '--markdown', '--multi']);

/** A usage error: one line on stderr and exit code 2, no stack trace. */
export function usageError(message: string): never {
  console.error(message);
  process.exit(2);
}

/** `freshOutput`, with an existing file reported as a usage error. */
export function freshOutputOrExit(path: string): string {
  try {
    return freshOutput(path);
  } catch (e) {
    usageError(String((e as Error).message));
  }
}

/**
 * `freshOutputOrExit` for several files: every path is checked before any is
 * created, so a refusal on the last one leaves no half-written set behind
 * that would block the next run.
 */
export function freshOutputsOrExit(paths: readonly string[]): void {
  for (const path of paths) {
    if (existsSync(path)) usageError(`${path} already exists; pick a new file so two runs never mix`);
  }
  for (const path of paths) freshOutputOrExit(path);
}

export function positional(n: number, usage: string): string[] {
  const args: string[] = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    // flag() reads only "--name value". Refused here, "--name=value" would be
    // skipped as an unknown flag and its default used without a word.
    if (a.startsWith('--') && a.includes('=')) {
      const at = a.indexOf('=');
      usageError(`${a}: write the value as a separate argument (${a.slice(0, at)} ${a.slice(at + 1)})`);
    }
    if (a.startsWith('--')) {
      if (!BOOLEAN_FLAGS.has(a)) i++;
      continue;
    }
    args.push(a);
  }
  if (args.length < n) usageError(usage);
  return args;
}

export function flag(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  return v === undefined || v.startsWith('--') ? fallback : v;
}

export const hasFlag = (name: string) => process.argv.includes(`--${name}`);

/** A numeric flag. An empty or non-numeric value is a usage error, never 0 or NaN. */
export function numberFlag(name: string, fallback: number): number {
  const raw = flag(name, String(fallback));
  const v = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(v)) usageError(`--${name} must be a number, got ${JSON.stringify(raw)}`);
  return v;
}

export function intFlag(name: string, fallback: number): number {
  const v = Number(flag(name, String(fallback)));
  if (!Number.isInteger(v) || v < 1) usageError(`--${name} must be a positive integer`);
  return v;
}

/**
 * The SDK client for a live run, or exit before anything is spent. The key is
 * read from the environment by the SDK and never printed. ANTHROPIC_BASE_URL is
 * honoured on purpose: pointing it at a local stub is how to exercise a script
 * end to end for free.
 *
 * The SDK's own retries are off. Since SDK 1.17.0 they also send a request again
 * when the connection drops while a 2xx body is read, and the API may already
 * have billed that 2xx while only the last response's usage is recorded. The
 * client retries an HTTP error response instead, up to `maxRetries` times
 * (retryHttpErrors); nothing else is sent twice.
 */
export function liveClient(options: { timeout: number; maxRetries: number }): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ANTHROPIC_API_KEY is not set. Live runs call the real API and cost money; tests never need a key.');
    process.exit(2);
  }
  return new Anthropic({ timeout: options.timeout, maxRetries: 0, middleware: [retryHttpErrors(options.maxRetries)] });
}

/** Rate limits and server errors, 529 (overloaded) included. The API bills none of them. */
const retried = (status: number): boolean => status === 429 || status >= 500;

/**
 * Sends a request again after a 429 or 5xx response, up to `retries` times, waiting
 * what `retry-after-ms` or `retry-after` asks for (up to a minute), or else 0.5 s
 * doubling up to 8 s. A response with `x-should-retry: false` is returned as is.
 * Each attempt runs under the client's timeout of its own.
 */
export function retryHttpErrors(retries: number): Middleware {
  return async (request, next) => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await next(request);
      if (attempt >= retries || !retried(response.status) || response.headers.get('x-should-retry') === 'false') return response;
      await response.body?.cancel();
      await sleep(retryDelayMs(response.headers, attempt), request.signal);
    }
  };
}

function retryDelayMs(headers: Headers, attempt: number): number {
  const ms = Number(headers.get('retry-after-ms') ?? Number.NaN);
  const seconds = Number(headers.get('retry-after') ?? Number.NaN);
  const asked = Number.isFinite(ms) ? ms : seconds * 1000;
  if (asked > 0 && asked <= 60_000) return asked;
  return Math.min(500 * 2 ** attempt, 8000) * (1 - Math.random() * 0.25);
}

function sleep(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
