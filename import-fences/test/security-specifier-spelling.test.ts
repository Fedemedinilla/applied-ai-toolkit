import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check } from '../src/check.ts';
import { parseConfig } from '../src/config.ts';
import { diskSource } from '../src/files.ts';
import { places, run } from './helpers.ts';

const root = mkdtempSync(join(tmpdir(), 'import-fences-slash-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const web = { include: ['web/**', 'app.ts'] };
const fence = { rule: 'forbidden-import' as const, group: 'web', paths: ['server/**'] };
const config = { groups: { web }, rules: [fence] };
const crossing = "import { db } from '../server/db.ts';";
const rules = (files: Record<string, string>, using: Parameters<typeof run>[1] = config) => run(files, using).map((v) => v.rule);

/** The first argument of new URL() is a URL reference, not a module specifier: it needs no ./ and may be encoded. */
describe('new URL(x, import.meta.url) is resolved as a URL', () => {
  const at = (url: string) => `new Worker(new URL('${url}', import.meta.url));`;

  it('reports a forbidden path written without ./, percent-encoded or with backslashes', () => {
    expect(places(run({ 'app.ts': at('server/db.ts'), 'server/db.ts': '' }, config))).toEqual(['app.ts:1 forbidden-import']);
    for (const url of ['x/../../server/db.ts', '../s%65rver/db.ts', '%2e%2e/server/db.ts', '..\\\\server\\\\db.ts', 'file:../server/db.ts', '../ser\\tver/db.ts', '/server/db.ts', '//server/db.ts']) {
      expect(places(run({ 'web/a.ts': at(url), 'server/db.ts': '' }, config)), url).toEqual(['web/a.ts:1 forbidden-import']);
    }
  });

  it('follows a worker written without ./, as .js for a .ts file, or without an extension', () => {
    const files = { 'lib/worker.ts': crossing, 'server/db.ts': '' };
    expect(places(run({ ...files, 'app.ts': at('lib/worker.ts') }, config))).toEqual(['lib/worker.ts:1 forbidden-import']);
    for (const url of ['../lib/worker.js', '../lib/worker', '../lib/worker.ts?worker']) {
      expect(places(run({ ...files, 'web/a.ts': at(url) }, config)), url).toEqual(['lib/worker.ts:1 forbidden-import']);
    }
  });

  it('reports a forbidden package, by its name or by the path of its file', () => {
    const files = { 'node_modules/sdk/package.json': '{}', 'node_modules/sdk/worker.js': '' };
    const named = { groups: { web }, rules: [{ rule: 'forbidden-import' as const, group: 'web', specifiers: ['sdk', 'util'] }] };
    for (const url of ['sdk/worker.js', '../node_modules/sdk/worker.js']) expect(rules({ ...files, 'web/a.ts': at(url) }, named), url).toEqual(['forbidden-import']);
    // A folder called like a package is a path first.
    expect(rules({ 'web/a.ts': at('util/x.ts'), 'web/util/x.ts': '' }, named)).toEqual([]);
  });

  it('reads a name as a path first, and as a package only when it is installed', () => {
    const named = { groups: { web }, rules: [{ rule: 'forbidden-import' as const, group: 'web', specifiers: ['sdk'] }] };
    expect(rules({ 'node_modules/sdk/package.json': '{}', 'web/a.ts': at('sdk/x.ts'), 'web/sdk/x.ts': '' }, named)).toEqual([]);
    expect(rules({ 'web/a.ts': at('sdk/logo.png') }, named)).toEqual([]);
  });

  it('says nothing about a URL that names no file of the repository, and does not stop on one that does not parse', () => {
    for (const url of ['https://example.com/server/db.ts', 'data:text/plain,x', '../../server/db.ts', 'http://[']) expect(rules({ 'web/a.ts': at(url) }), url).toEqual([]);
  });
});

/** `pkg/../../server/db.ts` and `../node_modules/sdk/index.js` load the same file as the plain spelling. */
describe('a package or a file named through a path', () => {
  const files = {
    'node_modules/plain/package.json': '{}',
    'node_modules/sdk/package.json': '{}',
    'node_modules/sdk/index.js': 'export default 1;',
    'server/db.ts': '',
  };
  const byName = { groups: { web }, rules: [{ ...fence, specifiers: ['sdk'] }] };
  const single = { groups: { web }, rules: [{ rule: 'single-importer' as const, group: 'web', package: 'sdk', allow: [] }] };

  it('reports a package reached by the path of its file', () => {
    for (const s of ['../node_modules/sdk/index.js', '/node_modules/sdk/index.js', 'plain/../sdk/index.js']) {
      expect(rules({ ...files, 'web/a.ts': `import x from '${s}';` }, byName), s).toEqual(['forbidden-import']);
      expect(rules({ ...files, 'web/a.ts': `import x from '${s}';` }, single), s).toEqual(['single-importer']);
      expect(rules({ ...files, 'web/a.ts': `export * from '${s}';` }, single), s).toEqual(['no-reexport', 'single-importer']);
    }
    // A package hoisted above the root of the config, as in a workspace.
    expect(rules({ 'web/a.ts': "import x from '../../node_modules/sdk/index.js';" }, single)).toEqual(['single-importer']);
  });

  it('reports a specifier that starts at a package and climbs out of it', () => {
    for (const s of ['plain/../../server/db.ts', 'plain/%2e%2e/%2e%2e/server/db.ts']) expect(rules({ ...files, 'web/a.ts': `import x from '${s}';` }, byName), s).toHaveLength(1);
  });

  it('reads the path as require() does too, where ?, # and % are characters of a folder name', () => {
    for (const s of ['./ok.ts#/../../node_modules/sdk/index.js', './ok.ts?/../../node_modules/sdk/index.js', 'plain/#/../../sdk', 'plain/%2e%2e/../../sdk']) {
      expect(rules({ ...files, 'web/ok.ts': '', 'web/a.cjs': `require('${s}');` }, byName), s).toEqual(['forbidden-import']);
      expect(rules({ ...files, 'web/ok.ts': '', 'web/a.cjs': `module.exports = require('${s}');` }, single), s).toEqual(['no-reexport', 'single-importer']);
    }
    // This one climbs out of node_modules, to a file that the walk does not follow.
    expect(rules({ ...files, 'web/a.cjs': "require('plain/#/../../../server/db.cjs');", 'server/db.cjs': '' }, byName)).toEqual(['unresolved-import']);
  });

  it('reads a percent-encoded path as import does, also when a file has the encoded name', () => {
    const encoded = { ...files, 'web/a.ts': "import './%2e%2e/server/db.ts';" };
    expect(rules(encoded)).toEqual(['forbidden-import']);
    expect(rules({ ...encoded, 'web/%2e%2e/server/db.ts': '' })).toEqual(['forbidden-import']);
  });

  it('still reports a path under node_modules that a rule forbids as a path', () => {
    const byPath = { groups: { web }, rules: [{ ...fence, paths: ['node_modules/sdk/**'] }] };
    expect(rules({ ...files, 'web/a.ts': "import x from '../node_modules/sdk/index.js';" }, byPath)).toEqual(['forbidden-import']);
  });

  it('reports a root path written with more than one slash, which the disk resolves too', () => {
    for (const [path, content] of Object.entries({ 'server/db.ts': '', 'web/a.ts': "import '/server/db.ts';\nimport '//server/db.ts';\nimport '///server/db.ts';\n" })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    expect(places(check(parseConfig(config), diskSource(root)).violations)).toEqual(['web/a.ts:1 forbidden-import', 'web/a.ts:2 forbidden-import', 'web/a.ts:3 forbidden-import']);
  });
});

/** tsc, Vite and Node pick different files for one specifier, so the walk has to read each of them. */
describe('a specifier that two files answer to', () => {
  it('./x.js with x.js and x.ts on disk: tsc compiles x.ts', () => {
    const files = { 'web/a.ts': "import '../shared/x.js';", 'shared/x.js': '', 'shared/x.ts': crossing, 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/x.ts:1 forbidden-import']);
  });

  it('./x with x.ts and x.js on disk: Vite and require() load x.js', () => {
    const files = { 'web/a.ts': "import '../shared/x';", 'shared/x.ts': '', 'shared/x.js': crossing, 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/x.js:1 forbidden-import']);
  });

  it('./folder with index.ts and index.js in it: Vite loads index.js', () => {
    const files = { 'web/a.ts': "import '../shared';", 'shared/index.ts': '', 'shared/index.js': crossing, 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/index.js:1 forbidden-import']);
  });

  it('./x with a file called x and x.ts on disk: tsc compiles x.ts', () => {
    const files = { 'web/a.ts': "import '../shared/x';", 'shared/x': '', 'shared/x.ts': crossing, 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/x.ts:1 forbidden-import']);
  });

  it('./x.jsx with x.jsx and x.ts on disk: tsc compiles x.ts', () => {
    const files = { 'web/a.ts': "import '../shared/x.jsx';", 'shared/x.jsx': '', 'shared/x.ts': crossing, 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/x.ts:1 forbidden-import']);
  });

  it('./x.js with x.ts and a folder called x.js on disk: Node loads the index file of the folder', () => {
    const files = { 'web/a.cjs': "require('../shared/x.js');", 'shared/x.ts': '', 'shared/x.js/index.js': "require('../../server/db.ts');", 'server/db.ts': '' };
    expect(places(run(files, config))).toEqual(['shared/x.js/index.js:1 forbidden-import']);
  });

  it('./x with x.ts and an x folder on disk: ./x/ is the folder for every tool, and so is ./x for require()', () => {
    const files = { 'shared/x.ts': '', 'shared/x/index.js': "require('../../server/db.ts');", 'server/db.ts': '' };
    expect(places(run({ ...files, 'web/a.ts': "import '../shared/x/';" }, config))).toEqual(['shared/x/index.js:1 forbidden-import']);
    expect(places(run({ ...files, 'web/a.cjs': "require('../shared/x');" }, config))).toEqual(['shared/x/index.js:1 forbidden-import']);
  });

  it('is one violation when both files are forbidden, and leaves out the types beside a .js file', () => {
    expect(places(run({ 'web/a.ts': "import '../server/db.js';", 'server/db.js': '', 'server/db.ts': '' }, config))).toEqual(['web/a.ts:1 forbidden-import']);
    expect(rules({ 'web/a.ts': "import '../shared/x.js';", 'shared/x.js': '', 'shared/x.d.ts': "import { Db } from '../server/db.ts';", 'server/db.ts': '' })).toEqual([]);
  });
});

describe('? and # in a specifier', () => {
  it('are characters of the path in require(): Node loads server/db.cjs, not web/ok.ts', () => {
    for (const c of ['#', '?']) {
      expect(rules({ 'web/a.cjs': `require('./ok.ts${c}/../../server/db.cjs');`, 'web/ok.ts': '', 'server/db.cjs': '' }), c).toEqual(['forbidden-import']);
    }
  });

  it('do not hide a package: Vite resolves sdk?x to sdk', () => {
    const files = { 'web/a.ts': "import * as sdk from 'sdk?x';" };
    expect(rules(files, { groups: { web }, rules: [{ rule: 'single-importer', group: 'web', package: 'sdk', allow: [] }] })).toEqual(['single-importer']);
    expect(rules(files, { groups: { web }, rules: [{ rule: 'forbidden-import', group: 'web', specifiers: ['sdk'] }] })).toEqual(['forbidden-import']);
  });

  it('are cut in linear time: 100,000 of them before a line break', { timeout: 60_000 }, () => {
    const files = { 'web/a.ts': `import './${'#'.repeat(100_000)}\\n';` };
    const before = process.cpuUsage();
    expect(rules(files)).toEqual(['unresolved-import']);
    const { user, system } = process.cpuUsage(before);
    expect((user + system) / 1000).toBeLessThan(1000);
  });
});

/** On disk, because an in-memory tree has no file at `/index.ts` or `./index.ts` and hides a wrong path. */
describe('the root folder named by its path', () => {
  const tree = (name: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name, path)), { recursive: true });
      writeFileSync(join(root, name, path), content);
    }
    return diskSource(join(root, name));
  };
  const load = { import: "import '..';", url: "new Worker(new URL('..', import.meta.url));" };

  it('is its index file, whose imports are followed', () => {
    for (const [name, code] of Object.entries(load)) {
      const source = tree(`follow-${name}`, { 'web/a.ts': code, 'index.ts': "import './server/db.ts';", 'server/db.ts': '' });
      expect(places(check(parseConfig(config), source).violations), name).toEqual(['index.ts:1 forbidden-import']);
    }
  });

  it('is forbidden when its index file is', () => {
    for (const [name, code] of Object.entries(load)) {
      const source = tree(`forbid-${name}`, { 'web/a.ts': code, 'index.ts': '' });
      const byIndex = parseConfig({ groups: { web }, rules: [{ ...fence, paths: ['index.ts'] }] });
      expect(places(check(byIndex, source).violations), name).toEqual(['web/a.ts:1 forbidden-import']);
    }
  });
});
