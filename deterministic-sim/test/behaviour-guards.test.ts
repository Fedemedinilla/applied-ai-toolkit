// The guards at their edges: exact arithmetic and seeds in the public entry, the writing commands the
// guard hook names, the wiring of the two hooks, and what the test hook tells the agent on a failure.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decide, loadConfig } from '../.claude/hooks/guard-protected-paths.ts';
import { InvalidRecordError, mulDiv, parseRunRecord, RUN_FORMAT, start, stepRng } from '../src/index.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('mulDiv', () => {
  it('refuses a divisor that is not positive and a factor that is not a safe integer', () => {
    expect(() => mulDiv([7], -2, 'floor')).toThrow(RangeError);
    expect(() => mulDiv([2 ** 53, 1], 4, 'floor')).toThrow(RangeError);
  });
});

describe('a weighted pick', () => {
  it('refuses a fractional weight, also when the weights add up to a whole number', () => {
    expect(() => stepRng('s', 0, ['x']).pickWeighted('x', [1.5, 1.5])).toThrow(RangeError);
  });
});

describe('the seed length', () => {
  const record = { format: RUN_FORMAT, rulesetVersion: 'dice-1', inputs: [] };

  it('accepts 128 characters and refuses 129, in a new run and in a saved one', () => {
    expect(start('x'.repeat(128)).seed).toHaveLength(128);
    expect(parseRunRecord({ ...record, seed: 'x'.repeat(128) }).seed).toHaveLength(128);
    expect(() => start('x'.repeat(129))).toThrow(/1 to 128/u);
    expect(() => parseRunRecord({ ...record, seed: 'x'.repeat(129) })).toThrow(InvalidRecordError);
  });
});

describe('the guard and a shell command that writes a protected file', () => {
  const config = loadConfig(ROOT);
  const blocked = (command: string) => decide({ tool_name: 'Bash', tool_input: { command } }, ROOT, config, {}).block;

  it.each([
    'cp /tmp/x test/golden/runs.json',
    'echo {} | tee test/golden/runs.json',
    "perl -pi -e 's/1000/1200/' src/tournament/rules-v1.ts",
    'git restore test/purity.test.ts',
    'truncate -s 0 test/golden/runs.json',
    'dd if=/dev/zero of=test/golden/runs.json',
    'ln -sf /tmp/x test/purity.test.ts',
    'install /tmp/x test/purity.test.ts',
    'unlink test/purity.test.ts',
    'chmod 000 test/purity.test.ts',
    'echo x &> test/golden/runs.json',
    'echo x >| test/golden/runs.json',
    `python3 -c "open('test/golden/runs.json', 'w')"`,
    `node -e "require('fs').writeFileSync('test/golden/runs.json', '')"`,
  ])('refuses %s', (command) => {
    expect(blocked(command)).toBe(true);
  });
});

describe('.claude/settings.json', () => {
  type Hooks = Record<string, Array<{ matcher: string; hooks: Array<{ command: string }> }>>;
  const { hooks } = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as { hooks: Hooks };

  it.each([
    ['PreToolUse', 'guard-protected-paths.ts', ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']],
    ['PostToolUse', 'related-tests.ts', ['Edit', 'Write', 'MultiEdit']],
  ])('runs on %s the hook %s for every tool that writes', (event, script, tools) => {
    const entry = hooks[event]?.find((e) => e.hooks.some((h) => h.command.includes(`.claude/hooks/${script}`)));
    expect(existsSync(join(ROOT, '.claude/hooks', script))).toBe(true);
    const matcher = new RegExp(`^(?:${entry?.matcher ?? '(?!)'})$`, 'u');
    expect(tools.filter((tool) => !matcher.test(tool))).toEqual([]);
  });
});

describe('the related-tests hook, as a process', () => {
  /** Runs the hook on an edit in a scratch project whose `npx` prints 80 lines and exits with `status`. */
  function runWith(status: number) {
    const dir = mkdtempSync(join(tmpdir(), 'dsim-related-'));
    try {
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin/npx'), `#!/bin/sh\ni=1\nwhile [ $i -le 80 ]; do echo "output line $i."; i=$((i+1)); done\nexit ${status}\n`);
      chmodSync(join(dir, 'bin/npx'), 0o755);
      return spawnSync(process.execPath, [join(ROOT, '.claude/hooks/related-tests.ts')], {
        input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: join(dir, 'src/x.ts') } }),
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir, PATH: `${join(dir, 'bin')}${delimiter}${process.env['PATH'] ?? ''}` },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('exits 2 with the last 60 lines of the failing run on stderr', () => {
    const run = runWith(1);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('Related tests for src/x.ts failed with exit code 1:\noutput line 21.\n');
    expect(run.stderr).toContain('output line 80.');
    expect(run.stderr).not.toContain('output line 20.');
  });

  it('exits 0 and says nothing when the tests pass', () => {
    const run = runWith(0);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
  });
});
