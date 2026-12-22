import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CONFIG = new URL('../../.github/dependabot.yml', import.meta.url);
const tracked = (): string[] => execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);

interface Entry {
  readonly ecosystem: string;
  /** `directory`, or each item of a `directories` list. */
  readonly directories: readonly string[];
  readonly text: string;
  readonly field: (key: string) => string | undefined;
}

/**
 * Splits .github/dependabot.yml into its update entries. The file keeps one layout on purpose
 * (`  - package-ecosystem:` opens an entry, one key per line), so a line reader is enough and the
 * test needs no YAML dependency.
 */
function entries(text: string): Entry[] {
  const blocks = text.split(/^ {2}- (?=package-ecosystem:)/m).slice(1);
  return blocks.map((block) => {
    const field = (key: string) => new RegExp(`^\\s*${key}:\\s*"?([^"\\n#]*?)"?\\s*(?:#.*)?$`, 'm').exec(block)?.[1];
    const list = /^\s*directories:\s*\[([^\]]*)\]/m.exec(block)?.[1];
    const directories = list === undefined ? [field('directory') ?? '?'] : list.split(',').map((d) => d.trim().replace(/^"|"$/g, ''));
    return { ecosystem: field('package-ecosystem') ?? '', directories, text: block, field };
  });
}

/** What Dependabot has to watch, read from the files the repository tracks. */
function expectedTargets(files: readonly string[]): string[] {
  const dirOf = (file: string) => {
    const dir = file.split('/').slice(0, -1).join('/');
    return dir === '' ? '/' : `/${dir}`;
  };
  const targets = new Set<string>();
  for (const file of files) {
    if (file.includes('node_modules/')) continue;
    if (/(^|\/)package-lock\.json$/.test(file)) targets.add(`npm ${dirOf(file)}`);
    if (/(^|\/)composer\.lock$/.test(file)) targets.add(`composer ${dirOf(file)}`);
    if (/(^|\/)requirements[^/]*\.txt$/.test(file)) targets.add(`pip ${dirOf(file)}`);
    if (/(^|\/)pyproject\.toml$/.test(file)) {
      // A pyproject with no dependencies has nothing for Dependabot to bump.
      const deps = /^dependencies\s*=\s*\[([^\]]*)\]/m.exec(readFileSync(`${ROOT}/${file}`, 'utf8'))?.[1] ?? '';
      if (deps.trim() !== '') targets.add(`pip ${dirOf(file)}`);
    }
    // Dependabot reads .github/workflows/ from "/", and a composite action from its own folder.
    if (file.startsWith('.github/workflows/')) targets.add('github-actions /');
    if (/(^|\/)action\.ya?ml$/.test(file)) targets.add(`github-actions ${dirOf(file)}`);
  }
  return [...targets].sort();
}

describe('.github/dependabot.yml', () => {
  it('exists', () => {
    expect(existsSync(CONFIG)).toBe(true);
  });

  const text = existsSync(CONFIG) ? readFileSync(CONFIG, 'utf8') : '';
  const all = entries(text);

  it('has one entry per lockfile and covers the workflows and every composite action, and none for a stdlib-only pyproject', () => {
    expect(text).toMatch(/^version: 2$/m);
    const targets = all.flatMap((e) => e.directories.map((d) => `${e.ecosystem} ${d}`)).sort();
    expect(targets).toEqual(expectedTargets(tracked()));
    expect(targets).not.toContain('pip /site-check');
  });

  it.each(['npm /', 'npm /docs-site', 'composer /wp-hardening', 'github-actions /'])('covers %s', (target) => {
    expect(all.flatMap((e) => e.directories.map((d) => `${e.ecosystem} ${d}`))).toContain(target);
  });

  it('runs every entry weekly with a commit-message prefix and a small open-PR limit', () => {
    for (const e of all) {
      expect(e.field('interval'), e.ecosystem).toBe('weekly');
      expect(e.field('prefix'), e.ecosystem).toMatch(/^\S+$/);
      const limit = Number(e.field('open-pull-requests-limit'));
      expect(limit, e.ecosystem).toBeGreaterThanOrEqual(1);
      expect(limit, e.ecosystem).toBeLessThanOrEqual(10);
    }
  });

  it('runs every entry on Monday at 06:00 Buenos Aires time with a 7-day cooldown, as MAINTENANCE.md says', () => {
    for (const e of all) {
      expect(e.field('day'), e.ecosystem).toBe('monday');
      expect(e.field('time'), e.ecosystem).toBe('06:00');
      expect(e.field('timezone'), e.ecosystem).toBe('America/Argentina/Buenos_Aires');
      expect(e.text, e.ecosystem).toMatch(/^\s+cooldown:\s*\n\s+default-days:\s*7\s*$/m);
    }
  });

  // The table in MAINTENANCE.md, "What Dependabot opens".
  it.each([
    ['npm', '/', 'deps', 5],
    ['npm', '/docs-site', 'deps(docs-site)', 3],
    ['composer', '/wp-hardening', 'deps(wp-hardening)', 3],
    ['github-actions', '/', 'ci', 3],
  ] as const)('gives %s %s the prefix and open-PR limit of the MAINTENANCE.md table', (ecosystem, directory, prefix, limit) => {
    const entry = all.find((e) => e.ecosystem === ecosystem && e.directories.includes(directory));
    expect(entry?.field('prefix')).toBe(prefix);
    expect(Number(entry?.field('open-pull-requests-limit'))).toBe(limit);
  });

  it('gives dev dependencies of the root npm entry their own prefix', () => {
    expect(all.find((e) => e.ecosystem === 'npm' && e.directories.includes('/'))?.field('prefix-development')).toBe('deps-dev');
  });

  it('groups minor and patch updates into one PR per entry and leaves majors out of every group', () => {
    for (const e of all) {
      expect(e.text, e.ecosystem).toMatch(/^\s+groups:$/m);
      const types = [...e.text.matchAll(/^\s+update-types:\s*\[([^\]]*)\]/gm)].map((m) => (m[1] ?? '').replace(/["'\s]/g, ''));
      expect(types, e.ecosystem).toEqual(['minor,patch']);
    }
  });

  it('keeps exact pins exact: npm and Composer entries raise the pin instead of widening a range', () => {
    for (const e of all.filter((x) => x.ecosystem === 'npm' || x.ecosystem === 'composer')) {
      expect(e.field('versioning-strategy'), e.ecosystem).toBe('increase');
    }
  });

  it('keeps the root npm entry off @types/node majors past the runtime and off TypeScript 7', () => {
    // engines pins Node 24, so @types/node 25+ would type APIs that do not exist at runtime.
    // TypeScript 7 (the Go port) ships no compiler API, which import-fences and two tests use.
    const root = all.find((e) => e.ecosystem === 'npm' && e.directories.includes('/'));
    expect(root?.text).toMatch(/- dependency-name: "@types\/node"\s*\n\s+versions: \[">=25"\]/);
    expect(root?.text).toMatch(/- dependency-name: "typescript"\s*\n\s+versions: \[">=7"\]/);
  });

  it('sets no label, since the repository defines none for dependencies', () => {
    expect(text).not.toMatch(/^\s+labels:/m);
  });
});

/** A workflow's jobs, by name, each as its own text without comments. */
function jobsOf(file: string): Array<{ name: string; text: string }> {
  const text = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8').replace(/(^|\s)#.*$/gm, '');
  return (text.split(/^jobs:\n/m)[1] ?? '').split(/^ {2}(?=[\w-]+:$)/m).slice(1).map((job) => ({ name: job.split(':')[0] ?? '', text: job }));
}

const SCRIPTS = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }).scripts;
/** `text` with each `npm run <name>` replaced by that script, so an install inside a script counts too. */
const expand = (text: string): string => text.replace(/\bnpm run ([\w:-]+)/g, (all, name: string) => (SCRIPTS[name] === undefined ? all : expand(SCRIPTS[name])));
/** The npm installs a job runs, one command each. */
const installsOf = (job: string): string[] =>
  expand(job).split(/\n|&&|;/).filter((command) => /\bnpm (?:--prefix \S+ )?(?:ci|install|i)\b/.test(command)).map((command) => command.trim());

// Dependabot moves hundreds of packages in the lockfiles, and npm runs the install scripts of all of
// them, with a warning at most. In these two workflows such a script would run before the step that
// holds a token that can push, in the job that builds what npm publishes, or in the job that builds
// the public site. Without scripts, only the packages those jobs load can run code there.
describe('the installs of the workflows that publish', () => {
  it('are all seen, those inside a package.json script too', () => {
    const counts = (file: string) => Object.fromEntries(jobsOf(file).map((job) => [job.name, installsOf(job.text).length]));
    expect(counts('release.yml')).toEqual({ 'select-mode': 1, version: 2, pack: 1, publish: 1 });
    expect(counts('pages.yml')).toEqual({ build: 2, deploy: 0 });
  });

  it.each(['release.yml', 'pages.yml'])('run no install script of a dependency in %s', (file) => {
    const scripted = jobsOf(file)
      .filter((job) => !/^ {4}env:\n(?: {6}.*\n)*? {6}NPM_CONFIG_IGNORE_SCRIPTS: 'true'\n/m.test(job.text))
      .flatMap((job) => installsOf(job.text).filter((command) => !/ --ignore-scripts\b/.test(command)).map((command) => `${job.name}: ${command}`));
    expect(scripted).toEqual([]);
  });

  // npm also takes the flag with a value, a repeated flag, and the variable in any letter case, set
  // in a step or before the command. So only the spellings in use pass, and any other one fails.
  it.each(['release.yml', 'pages.yml'])('have nothing in %s that turns install scripts on again', (file) => {
    const settings = jobsOf(file).flatMap((job) =>
      expand(job.text).split(/\n|&&|;/).flatMap((line) => /[\w-]*ignore[-_]scripts.*/i.exec(line)?.[0].trim() ?? []));
    expect(settings.length).toBeGreaterThan(0);
    const inUse = /^(?:--ignore-scripts(?: --no-audit| --no-fund)*|NPM_CONFIG_IGNORE_SCRIPTS: 'true')$/;
    expect(settings.filter((setting) => !inUse.test(setting))).toEqual([]);
  });
});
