import { describe, expect, it } from 'vitest';
import { moduleRefs, parse } from '../src/extract.ts';
import { places, run } from './helpers.ts';

const specifiers = (code: string, path = 'a.ts') => moduleRefs(parse(path, code)).map((r) => [r.kind, r.specifier]);

/** `as`, `satisfies`, `!`, `<T>` and parentheses are erased: the code that runs is the bare form. */
describe('a type assertion around an import does not hide it', () => {
  it('reads the specifier of import() and require() through an assertion', () => {
    for (const arg of ["'sdk' as string", "'sdk' satisfies string", "'sdk'!", "<string>'sdk'", "('sdk')", "(('sdk') as any)!"]) {
      expect(specifiers(`await import(${arg});`), arg).toEqual([['dynamic', 'sdk']]);
      expect(specifiers(`require(${arg});`), arg).toEqual([['require', 'sdk']]);
    }
  });

  it('sees require() and createRequire() called through an assertion', () => {
    expect(specifiers("(require as any)('sdk');")).toEqual([['require', 'sdk']]);
    const created = "import { createRequire } from 'node:module';\nconst load = createRequire(import.meta.url) as NodeRequire;\nload('sdk');";
    expect(specifiers(created)).toEqual([['import', 'node:module'], ['require', 'sdk']]);
  });

  it('sees new URL() and a createRequire() namespace called through an assertion', () => {
    for (const callee of ['(URL as any)', 'URL!', '(URL)', '(<any>URL)', '(URL satisfies unknown)']) {
      expect(specifiers(`new ${callee}('../server/db.ts', import.meta.url);`), callee).toEqual([['url', '../server/db.ts']]);
    }
    for (const namespace of ['(m as any)', 'm!', '(m)']) {
      const code = `import * as m from 'node:module';\n${namespace}.createRequire(import.meta.url)('sdk');\nconst load = ${namespace}.createRequire(import.meta.url);\nload('sdk');`;
      expect(specifiers(code), namespace).toEqual([['import', 'node:module'], ['require', 'sdk'], ['require', 'sdk']]);
    }
  });

  it('single-importer reports each form, and a computed import stays computed', () => {
    const v = run(
      { 'src/a.ts': "await import('sdk' as string);", 'src/b.ts': "(require as any)('sdk');", 'src/c.ts': 'await import(name as string);' },
      { groups: { all: { include: ['src/**'] } }, rules: [{ rule: 'single-importer', group: 'all', package: 'sdk', allow: [] }, { rule: 'dynamic-import', group: 'all' }] },
    );
    expect(places(v)).toEqual(['src/a.ts:1 single-importer', 'src/b.ts:1 single-importer', 'src/c.ts:1 dynamic-import']);
  });

  it('sees import.meta.glob() and new URL() written with (import.meta as any)', () => {
    const files = {
      'web/a.ts': "const mods = (import.meta as any).glob('../server/*.ts');",
      'web/b.ts': "const w = new Worker(new URL('../server/db.ts', (import.meta as any).url));",
      'web/c.ts': "const w = new Worker(new URL('../server/db.ts', import.meta.url as string));",
      'server/db.ts': '',
    };
    const v = run(files, {
      groups: { web: { include: ['web/**'] } },
      rules: [{ rule: 'forbidden-import', group: 'web', paths: ['server/**'] }, { rule: 'dynamic-import', group: 'web' }],
    });
    expect(places(v)).toEqual(['web/a.ts:1 dynamic-import', 'web/a.ts:1 unresolved-import', 'web/b.ts:1 forbidden-import', 'web/c.ts:1 forbidden-import']);
  });
});

/** TypeScript parses import.defer(x) as a call of a meta property, not of the import keyword. */
describe('import.defer() and import.source() are imports', () => {
  it('lists them as dynamic imports, literal or computed', () => {
    for (const phase of ['defer', 'source']) {
      expect(specifiers(`await import.${phase}('sdk');`), phase).toEqual([['dynamic', 'sdk']]);
      expect(specifiers(`await import.${phase}(name);`), phase).toEqual([['dynamic', null]]);
    }
    expect(specifiers('import.meta.resolve("sdk");')).toEqual([]);
  });

  it('forbidden-import, single-importer and dynamic-import report them', () => {
    const files = { 'web/a.ts': "await import.defer('../server/db.ts');", 'web/b.ts': "await import.defer('sdk');", 'web/c.ts': 'await import.defer(name);', 'server/db.ts': '' };
    const v = run(files, {
      groups: { web: { include: ['web/**'] } },
      rules: [
        { rule: 'forbidden-import', group: 'web', paths: ['server/**'], external: ['sdk'], transitive: false },
        { rule: 'single-importer', group: 'web', package: 'sdk', allow: [] },
        { rule: 'dynamic-import', group: 'web' },
      ],
    });
    expect(places(v)).toEqual(['web/a.ts:1 forbidden-import', 'web/b.ts:1 single-importer', 'web/c.ts:1 dynamic-import']);
  });
});
