import { describe, expect, it } from 'vitest';
import { parse, reexports } from '../src/extract.ts';

const leaks = (code: string, path = 'a.ts') => reexports(parse(path, code), (s) => s === 'sdk').length;

describe('no-reexport follows the value to every way out it names', () => {
  it('through a type assertion or an instantiation, which the compiler erases', () => {
    for (const code of [
      'export const make = Client as any;',
      'export const make = Client<string>;',
      'export default Client satisfies unknown;',
      'const k = Client!;\nexport { k };',
      'export class K extends (Client as any) {}',
      'export const make = (sdk as any).Client;',
      '(module as any).exports = Client;',
    ]) {
      expect(leaks(`import Client, * as sdk from 'sdk';\n${code}`), code).toBe(1);
    }
  });

  it('through a chain of CommonJS assignments', () => {
    for (const code of ['module.exports = exports = C;', 'exports = module.exports = C;', 'exports.a = exports.b = C;', 'exports.a = local = C;', "module['exports'] = C;", "module['exports'].a = C;"]) {
      expect(leaks(`const C = require('sdk');\n${code}`, 'a.cjs'), code).toBe(1);
    }
    for (const code of ['local = other = C;', 'module.exports = exports = other;', 'module.id = C;']) {
      expect(leaks(`const C = require('sdk');\n${code}`, 'a.cjs'), code).toBe(0);
    }
  });

  it('through a subclass written as an expression', () => {
    expect(leaks("import Client from 'sdk';\nexport const K = class extends Client {};")).toBe(1);
    expect(leaks("const Client = require('sdk');\nmodule.exports = { K: class extends Client {} };", 'a.cjs')).toBe(1);
    expect(leaks("import Client from 'sdk';\nexport const K = class extends Other {};")).toBe(0);
  });

  it('through await import()', () => {
    expect(leaks("export const sdk = await import('sdk');")).toBe(1);
    expect(leaks("export const Client = (await import('sdk')).Client;")).toBe(1);
    expect(leaks("const { Client } = await import('sdk');\nexport { Client };")).toBe(1);
    expect(leaks("export const other = await import('other');")).toBe(0);
  });
});

/** Counted in CPU time, so a busy machine does not fail them. Before the fix 3,000 aliases took more than ten seconds. */
describe('no-reexport reads a long file once', () => {
  const cpuMs = (work: () => void): number => {
    const before = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1000;
  };

  it('when 3,000 aliases are declared in reverse order', { timeout: 60_000 }, () => {
    const n = 3000;
    const lines = Array.from({ length: n }, (_, i) => `const a${i} = a${i + 1};`);
    const file = parse('a.ts', ["import Client from 'sdk';", ...lines, `const a${n} = Client;`, 'export { a0 };'].join('\n'));
    let found = 0;
    const ms = cpuMs(() => (found = reexports(file, (s) => s === 'sdk').length));
    expect(found).toBe(1);
    expect(ms).toBeLessThan(1000);
  });

  it('when one declaration takes 3,000 names from 3,000 values', { timeout: 60_000 }, () => {
    const names = (letter: string) => Array.from({ length: 3000 }, (_, i) => `${letter}${i}`).join(', ');
    const file = parse('a.ts', `import Client from 'sdk';\nconst [${names('a')}] = [${names('b')}];\nconst b2999 = Client;\nexport { a0 };`);
    let found = 0;
    const ms = cpuMs(() => (found = reexports(file, (s) => s === 'sdk').length));
    expect(found).toBe(1);
    expect(ms).toBeLessThan(1000);
  });

  it('when each of the 10,000 values it takes is an alias of the client', { timeout: 60_000 }, () => {
    const numbers = Array.from({ length: 10_000 }, (_, i) => i);
    const names = (letter: string) => numbers.map((i) => `${letter}${i}`).join(', ');
    const aliases = numbers.map((i) => `const b${i} = k;`);
    const file = parse('a.ts', ["import Client from 'sdk';", `const [${names('a')}] = [${names('b')}];`, ...aliases, 'const k = Client;', 'export { a0 };'].join('\n'));
    let found = 0;
    const ms = cpuMs(() => (found = reexports(file, (s) => s === 'sdk').length));
    expect(found).toBe(1);
    expect(ms).toBeLessThan(1000);
  });
});
