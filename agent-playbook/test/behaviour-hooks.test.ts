// The two hooks as Claude Code runs them: the guard's override and symbolic links, the file types
// related-tests runs for, and when session-start.sh installs again.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { relatedTestArgs } from '../claude/hooks/related-tests.ts';

const GUARD = fileURLToPath(new URL('../claude/hooks/guard-protected-paths.ts', import.meta.url));
const CONFIG = new URL('../claude/protected.json', import.meta.url);
const SESSION = new URL('../scripts/session-start.sh', import.meta.url);

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'agent-playbook-behaviour-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('guard-protected-paths', () => {
  let root: string;
  beforeEach(() => {
    root = join(tmp, 'project');
    mkdirSync(join(root, '.claude'), { recursive: true });
    mkdirSync(join(root, 'test/golden'), { recursive: true });
    copyFileSync(CONFIG, join(root, '.claude/protected.json'));
  });

  const exit = (projectDir: string, filePath: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: filePath } }),
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', CLAUDE_PROJECT_DIR: projectDir, ...env },
    }).status;

  it.each(['0', 'false', '', 'no'])('stays closed with AGENT_ALLOW_PROTECTED="%s": only 1 opens it', (value) => {
    expect(exit(root, 'test/golden/a.json', { AGENT_ALLOW_PROTECTED: value })).toBe(2);
  });

  it('blocks a protected path that is itself a link to an unprotected file', () => {
    writeFileSync(join(tmp, 'elsewhere.json'), '{}');
    symlinkSync(join(tmp, 'elsewhere.json'), join(root, 'test/golden/linked.json'));
    expect(exit(root, 'test/golden/linked.json')).toBe(2);
  });

  it('resolves links when the project folder is itself reached through one', () => {
    symlinkSync(root, join(tmp, 'alias'));
    symlinkSync(join(root, 'test/golden'), join(root, 'g'));
    expect(exit(join(tmp, 'alias'), 'g/race.json')).toBe(2);
  });
});

describe('related-tests', () => {
  it.each(['src/view.tsx', 'src/mod.mts'])('runs the tests of %s', (file) => {
    expect(relatedTestArgs(file)).toContain(file);
  });
});

describe('session-start.sh', () => {
  const WANTED = '99.1.0';
  const write = (path: string, text: string) => {
    writeFileSync(path, text);
    chmodSync(path, 0o755);
  };
  const fakeNode = (version: string) => `#!/bin/sh\n[ "$1" = "--version" ] && echo v${version}\n`;

  /** A project with fake node, npm, curl and uname on PATH, as session-start.test.ts builds it. */
  function project(imageNode: string, machine: string) {
    const dir = join(tmp, 'project');
    const bin = join(tmp, 'bin');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    mkdirSync(bin);
    copyFileSync(SESSION, join(dir, 'scripts/session-start.sh'));
    writeFileSync(join(dir, '.node-version'), `${WANTED}\n`);
    writeFileSync(join(dir, 'package-lock.json'), '{}\n');
    write(join(bin, 'node'), fakeNode(imageNode));
    write(join(bin, 'uname'), `#!/bin/sh\necho ${machine}\n`);
    write(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules\necho "$*" >> "${join(tmp, 'npm.log')}"\n`);
    write(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; *) url="$1"; shift ;; esac; done\necho "$url" >> "${join(tmp, 'curl.log')}"\ncp "${tmp}/$(basename "$url")" "$out"\n`);
    const run = () =>
      spawnSync('bash', [join(dir, 'scripts/session-start.sh')], {
        encoding: 'utf8',
        env: { PATH: `${bin}:/usr/bin:/bin`, XDG_CACHE_HOME: join(tmp, 'cache'), CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: dir },
      }).status;
    return { dir, bin, run };
  }

  it('runs npm ci again when .node-version changes', () => {
    const { dir, bin, run } = project(WANTED, 'x86_64');
    expect(run()).toBe(0);
    writeFileSync(join(dir, '.node-version'), '99.2.0\n');
    write(join(bin, 'node'), fakeNode('99.2.0'));
    expect(run()).toBe(0);
    expect(readFileSync(join(tmp, 'npm.log'), 'utf8').trim().split('\n')).toHaveLength(2);
  });

  it.each(['aarch64', 'arm64'])('downloads the arm64 build on %s', (machine) => {
    const name = `node-v${WANTED}-linux-arm64`;
    mkdirSync(join(tmp, 'release', name, 'bin'), { recursive: true });
    write(join(tmp, 'release', name, 'bin/node'), fakeNode(WANTED));
    expect(spawnSync('tar', ['-cJf', join(tmp, `${name}.tar.xz`), '-C', join(tmp, 'release'), name]).status).toBe(0);
    const sum = createHash('sha256').update(readFileSync(join(tmp, `${name}.tar.xz`))).digest('hex');
    writeFileSync(join(tmp, 'SHASUMS256.txt'), `${sum}  ${name}.tar.xz\n`);
    const { run } = project('22.0.0', machine);
    expect(run()).toBe(0);
    expect(readFileSync(join(tmp, 'curl.log'), 'utf8')).toContain(`/${name}.tar.xz`);
  });
});
