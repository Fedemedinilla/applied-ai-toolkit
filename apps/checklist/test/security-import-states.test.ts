// The site-check file comes from whoever audited the site. A state is a word of a fixed list, and
// the names every object inherits ("constructor", "toString", "__proto__") are not on it. Taken as
// a state, they put a function or an object in the run, which IndexedDB then refuses to store and
// this app refuses to load back.

import { describe, expect, it } from 'vitest';
import { parseRun, serialiseRun, setState } from '../src/run.ts';
import { importSiteCheck } from '../src/sitecheck-import.ts';
import { at, loadCatalogue, ok, runWith } from './helpers.ts';

const catalogue = loadCatalogue();

const files: ReadonlyArray<readonly [string, (state: string) => string]> = [
  ['datos.json', (estado) => `{"schema_version":1,"meta":{"dominio":"workshop.test","inicio_utc":"2026-10-20T10:00:00Z"},"checks":[{"id":"EXT-07","estado":"${estado}"}]}`],
  ['run.json', (state) => `{"schema_version":2,"meta":{"domain":"workshop.test","started_utc":"2026-10-20T10:00:00Z"},"checks":[{"id":"EXT-07","state":"${state}"}]}`],
];

describe.each(files)('a state that %s does not define', (_name, file) => {
  it.each(['constructor', 'toString', '__proto__'])('%s is an unreadable entry, and the run can still be saved and loaded back', (state) => {
    const mine = ok(setState(catalogue, runWith(catalogue, 'wordpress'), 'EXT-04', 'fail', at(0)));
    const result = importSiteCheck(catalogue, mine, file(state), at(1));
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    expect.soft(result.summary).toMatchObject({ applied: [], invalid: 1 });
    expect.soft(result.run.marks['EXT-07']).toBeUndefined();
    // What IndexedDB does with the run on save, and what the app does with its own export.
    expect.soft(() => structuredClone(result.run)).not.toThrow();
    expect.soft(parseRun(serialiseRun(result.run)).ok).toBe(true);
  });
});
