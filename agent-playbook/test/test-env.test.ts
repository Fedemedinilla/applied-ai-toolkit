import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyTestEnv, crossingNames, DEFAULT_POLICY, envLeaks, type IsolationPolicy } from '../src/test-env.ts';

/** The default policy plus a database prefix, with the two names a local stack needs kept. */
const POLICY: IsolationPolicy = {
  ...DEFAULT_POLICY,
  prefixes: [...DEFAULT_POLICY.prefixes, 'SUPABASE_'],
  keep: new Set(['SUPABASE_EXPERIMENTAL_STACK', 'SUPABASE_NATIVE_POSTGRES_USER']),
};

/** A session environment with credentials loaded. Every value is fake. */
const session = (): NodeJS.ProcessEnv => ({
  APP_ANTHROPIC_KEY: 'session-value',
  ANTHROPIC_API_KEY: 'session-value',
  ANTHROPIC_BASE_URL: 'https://proxy.example.test',
  ANTHROPIC_CUSTOM_HEADERS: 'x-session: 1',
  ANTHROPIC_LOG: 'debug',
  CLAUDE_CODE_OAUTH_TOKEN: 'session-value',
  SUPABASE_ACCESS_TOKEN: 'session-value',
  SUPABASE_SECRET_KEY: 'session-value',
  SUPABASE_EXPERIMENTAL_STACK: '1',
  SUPABASE_NATIVE_POSTGRES_USER: 'postgres',
  PUBLIC_APP_URL: 'https://app.example.test',
  PATH: '/usr/bin',
});

describe('applyTestEnv', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'agent-playbook-env-'));
    writeFileSync(join(root, '.env.test'), 'APP_ANTHROPIC_KEY=placeholder-test\nSUPABASE_SECRET_KEY=placeholder-test\n');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('reports each leak by name, then leaves test values, kept names and unrelated variables', () => {
    const env = session();
    expect(envLeaks(root, POLICY, env)).toEqual([
      'ANTHROPIC_API_KEY: comes from the session environment',
      'ANTHROPIC_BASE_URL: comes from the session environment',
      "ANTHROPIC_CONFIG_DIR: does not hold the test file's value",
      'ANTHROPIC_CUSTOM_HEADERS: comes from the session environment',
      'ANTHROPIC_LOG: comes from the session environment',
      "APP_ANTHROPIC_KEY: does not hold the test file's value",
      'CLAUDE_CODE_OAUTH_TOKEN: comes from the session environment',
      'SUPABASE_ACCESS_TOKEN: comes from the session environment',
      "SUPABASE_SECRET_KEY: does not hold the test file's value",
    ]);

    applyTestEnv(root, POLICY, env);

    expect(env).toEqual({
      ANTHROPIC_CONFIG_DIR: join(root, '.no-anthropic-profile'),
      APP_ANTHROPIC_KEY: 'placeholder-test',
      SUPABASE_SECRET_KEY: 'placeholder-test',
      SUPABASE_EXPERIMENTAL_STACK: '1',
      SUPABASE_NATIVE_POSTGRES_USER: 'postgres',
      PUBLIC_APP_URL: 'https://app.example.test',
      PATH: '/usr/bin',
    });
    expect(envLeaks(root, POLICY, env)).toEqual([]);
  });

  it('never prints a value', () => {
    const report = envLeaks(root, POLICY, session()).join('\n');
    expect(report).not.toContain('session-value');
    expect(report).not.toContain('proxy.example.test');
  });

  it('keeps what the local file overrides on purpose, even under an isolated prefix', () => {
    writeFileSync(join(root, '.env.test.local'), 'ANTHROPIC_BASE_URL=http://127.0.0.1:9999\nSUPABASE_SECRET_KEY=local-stack\n');
    const env = session();

    applyTestEnv(root, POLICY, env);

    expect(env['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:9999');
    expect(env['SUPABASE_SECRET_KEY']).toBe('local-stack');
    expect(env['ANTHROPIC_LOG']).toBeUndefined();
    expect(envLeaks(root, POLICY, env)).toEqual([]);
  });

  it('reads a test file saved with a byte order mark and CRLF line ends', () => {
    writeFileSync(join(root, '.env.test'), '\uFEFFAPP_ANTHROPIC_KEY=placeholder-test\r\nSUPABASE_SECRET_KEY=placeholder-test\r\n');
    const env = session();
    applyTestEnv(root, POLICY, env);
    expect(env['APP_ANTHROPIC_KEY']).toBe('placeholder-test');
    expect(env['SUPABASE_SECRET_KEY']).toBe('placeholder-test');
    expect(Object.keys(env).filter((name) => name.includes('\uFEFF'))).toEqual([]);
    expect(envLeaks(root, POLICY, env)).toEqual([]);
  });

  it('throws without the test file, because the suite would run on the session values', () => {
    rmSync(join(root, '.env.test'));
    expect(() => applyTestEnv(root, POLICY, session())).toThrow(/Missing .*\.env\.test/);
  });

  it('touches only the env object it is given', () => {
    const before = { ...process.env };
    applyTestEnv(root, POLICY, session());
    expect(process.env).toEqual(before);
  });
});

// Why the isolation exists: the SDK reads these variables even when it is given a key.
describe('the Anthropic SDK and the session environment', () => {
  const NAMES = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_LOG'] as const;
  let saved: Partial<Record<(typeof NAMES)[number], string>>;

  beforeEach(() => {
    saved = {};
    for (const name of NAMES) {
      const value = process.env[name];
      if (value !== undefined) saved[name] = value;
    }
  });

  afterEach(() => {
    for (const name of NAMES) {
      const value = saved[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('takes the base URL and the log level from the environment despite an explicit apiKey', () => {
    process.env['ANTHROPIC_BASE_URL'] = 'https://proxy.example.test';
    process.env['ANTHROPIC_LOG'] = 'debug';
    const client = new Anthropic({ apiKey: 'placeholder-test' });
    expect(client.baseURL).toBe('https://proxy.example.test');
    expect(client.logLevel).toBe('debug');
  });

  it('goes back to its defaults once the isolation has removed them', () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-playbook-sdk-'));
    try {
      writeFileSync(join(root, '.env.test'), 'APP_ANTHROPIC_KEY=placeholder-test\n');
      // The session values are in process.env, as in the test above, so the client below would
      // take them if the isolation left them in place. afterEach restores what was there.
      process.env['ANTHROPIC_BASE_URL'] = 'https://proxy.example.test';
      process.env['ANTHROPIC_LOG'] = 'debug';
      const env: NodeJS.ProcessEnv = { ANTHROPIC_BASE_URL: process.env['ANTHROPIC_BASE_URL'], ANTHROPIC_LOG: process.env['ANTHROPIC_LOG'] };
      applyTestEnv(root, DEFAULT_POLICY, env);
      expect(Object.keys(env).sort()).toEqual(['ANTHROPIC_CONFIG_DIR', 'APP_ANTHROPIC_KEY']);
      for (const name of NAMES) {
        const value = env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      const client = new Anthropic({ apiKey: 'placeholder-test' });
      expect(client.baseURL).toBe('https://api.anthropic.com');
      expect(client.logLevel).not.toBe('debug');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// With every ANTHROPIC_* variable gone, the SDK looks for the profile a person or an agent signed in
// with, by default under the home folder, and a client built without a key sends its token.
describe('the Anthropic SDK and a profile signed in on disk', () => {
  const saved = { ...process.env };
  let home: string;

  /** A folder with one signed-in profile, as the SDK reads it. The token is fake. */
  const signIn = (config: string): void => {
    mkdirSync(join(config, 'configs'), { recursive: true });
    mkdirSync(join(config, 'credentials'), { recursive: true, mode: 0o700 });
    writeFileSync(join(config, 'configs/default.json'), JSON.stringify({ version: '1.0', authentication: { type: 'user_oauth' } }));
    const credentials = { version: '1.0', type: 'oauth_token', access_token: 'fake-profile-token', expires_at: Math.floor(Date.now() / 1000) + 3600 };
    writeFileSync(join(config, 'credentials/default.json'), JSON.stringify(credentials), { mode: 0o600 });
  };

  /** The credential a client built without a key puts on its request. The fetch is a fake. */
  const credentialSent = async (): Promise<string | null> => {
    let sent: string | null = null;
    const client = new Anthropic({
      maxRetries: 0,
      fetch: async (_url, init) => {
        const headers = new Headers(init?.headers);
        sent = headers.get('authorization') ?? headers.get('x-api-key');
        return Response.json({}, { status: 400 });
      },
    });
    await client.models.list().catch(() => undefined);
    return sent;
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'agent-playbook-profile-'));
    writeFileSync(join(home, '.env.test'), 'APP_ANTHROPIC_KEY=placeholder-test\n');
    for (const name of Object.keys(process.env)) if (name.startsWith('ANTHROPIC_') || name === 'XDG_CONFIG_HOME') delete process.env[name];
    process.env['HOME'] = home;
    signIn(join(home, '.config/anthropic'));
  });

  afterEach(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
    rmSync(home, { recursive: true, force: true });
  });

  it('sends the token of the profile when nothing isolates it, so the tests below are not vacuous', async () => {
    expect(await credentialSent()).toBe('Bearer fake-profile-token');
  });

  it('sends no credential once applyTestEnv has run', async () => {
    applyTestEnv(home, DEFAULT_POLICY, process.env);
    expect(await credentialSent()).toBeNull();
    expect(envLeaks(home, DEFAULT_POLICY, process.env)).toEqual([]);
  });

  it('sends none either when the session had pointed the SDK at an empty folder, which the cleaning removes', async () => {
    process.env['ANTHROPIC_CONFIG_DIR'] = join(home, 'empty');
    expect(await credentialSent()).toBeNull();
    applyTestEnv(home, DEFAULT_POLICY, process.env);
    expect(await credentialSent()).toBeNull();
  });

  it('keeps a folder that a test file names on purpose, and leaves it alone when the policy does not isolate the SDK', () => {
    writeFileSync(join(home, '.env.test.local'), `ANTHROPIC_CONFIG_DIR=${join(home, 'on-purpose')}\n`);
    const named: NodeJS.ProcessEnv = {};
    applyTestEnv(home, DEFAULT_POLICY, named);
    expect(named['ANTHROPIC_CONFIG_DIR']).toBe(join(home, 'on-purpose'));
    rmSync(join(home, '.env.test.local'));
    const other: NodeJS.ProcessEnv = {};
    applyTestEnv(home, { ...DEFAULT_POLICY, prefixes: ['CLAUDE_'] }, other);
    expect(Object.keys(other)).toEqual(['APP_ANTHROPIC_KEY']);
  });
});

describe('crossingNames', () => {
  it('flags an app variable that shares a prefix with the agent session', () => {
    expect(crossingNames(['APP_ANTHROPIC_KEY', 'ANTHROPIC_API_KEY', 'PUBLIC_APP_URL'])).toEqual(['ANTHROPIC_API_KEY']);
    expect(crossingNames(['APP_ANTHROPIC_KEY', 'APP_DATABASE_URL'])).toEqual([]);
  });
});

// The template's exclude replaces Vitest's default '**/node_modules/**'. With a root-only glob, a
// subfolder with its own node_modules (a docs site, say) has its dependencies' tests collected.
describe('templates/vitest-config.ts', () => {
  it('excludes node_modules and dist at any depth, as the root config of this repository does', () => {
    const template = readFileSync(new URL('../templates/vitest-config.ts', import.meta.url), 'utf8');
    const exclude = /exclude:\s*\[([^\]]*)\]/.exec(template)?.[1]?.split(',').map((g) => g.trim().replace(/^'|'$/g, ''));
    expect(exclude).toEqual(['**/node_modules/**', '**/dist/**']);
  });
});
