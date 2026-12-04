// Draws human WhatsApp-style messages for slop-lint's labelled set from MultiWOZ 2.2
// (github.com/budzianowski/multiwoz, MIT, commit fe0c8e65cfcd8462bd33c86e35f21addc84ca82b; its license is in
// slop-lint/research/MULTIWOZ-LICENSE).
// MultiWOZ is written chat between two crowd workers, one playing a visitor and one a booking
// clerk, for goals the dataset invented. Its venues, streets, phone numbers, postcodes and towns
// are real places in and around Cambridge, and the labelled set is fiction
// (prose-rewriter/test/fixtures.test.ts), so this script replaces each of them with an invented one.
//
// The sample is fixed by a seed: one turn from each dialogue of the test split, dialogues in a
// seeded order, until the turns hold `--sentences` sentences. No turn is skipped for how it reads,
// so the choice cannot favour turns slop-lint leaves alone.
//
// Usage: node slop-lint/scripts/multiwoz-sample.ts <multiwoz folder> --first <n> --sentences <n>
// The folder holds MultiWOZ_2.2/test/dialogues_00{1,2}.json and db/*_db.json from that commit.
// It prints the items as JSON, numbered from --first, for slop-lint/fixtures/whatsapp/en.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitSentences } from '../src/text.ts';

export const MULTIWOZ_COMMIT = 'fe0c8e65cfcd8462bd33c86e35f21addc84ca82b';
export const SEED = 20261204;

/** A small seeded generator (mulberry32), so the sample is the same on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

// Invented words for venue names. Pairs of them name the venues: none is meant to be a real place.
const FIRST = ['Larkmoor', 'Fennick', 'Quillby', 'Brackwell', 'Ostrey', 'Wendle', 'Pellam', 'Corriby', 'Thistlow', 'Marrowby', 'Sallen', 'Dunmoss', 'Penthorn', 'Gilsby', 'Tarrow', 'Velling'];
// The second word says nothing of what the venue is, so a restaurant never comes out as a museum.
const SECOND = ['House', 'Rooms', 'Hall', 'Lodge', 'Court', 'Yard', 'Arms', 'Corner', 'Place', 'Gate', 'Row', 'Mill', 'Barn', 'Grange', 'Cross', 'Well'];
// Car makes for the taxis: a make is a real company, so a plain body style takes its place.
const BODIES = ['saloon', 'estate', 'hatchback', 'coupe', 'minivan'];
const STREETS = ['Pellam Road', 'Quillby Street', 'Ostrey Lane', 'Wendle Way', 'Corriby Avenue', 'Thistlow Row', 'Marrowby Close', 'Sallen Terrace', 'Dunmoss Hill', 'Gilsby Drive', 'Tarrow Walk', 'Velling Place'];

/** The real towns of the train table, and the invented ones that stand for them. */
export const TOWNS: Readonly<Record<string, string>> = {
  'london kings cross': 'harlan central',
  'london liverpool street': 'harlan eastgate',
  'birmingham new street': 'brennick new street',
  'bishops stortford': 'calderby',
  'stansted airport': 'ostley airport',
  'kings lynn': 'saltmere',
  broxbourne: 'wickhollow',
  cambridge: 'wexbridge',
  ely: 'dunmere',
  leicester: 'osterholt',
  norwich: 'fenrow',
  peterborough: 'quenby',
  stevenage: 'larchford',
  london: 'harlan',
  birmingham: 'brennick',
  stansted: 'ostley',
};

/**
 * Real names the databases do not list, found by reading the sample. Each is a place in
 * Cambridge or a district of it that a worker typed from memory.
 */
export const EXTRA: Readonly<Record<string, string>> = {
  addenbrookes: 'ferrow general',
  liverpool: 'eastgate',
  tipin: 'orrin quay',
  "addenbrooke's": 'ferrow general',
  chesterton: 'east wendle',
  'trinity lane': 'thistlow lane',
};

interface Turn {
  speaker: 'USER' | 'SYSTEM';
  utterance: string;
}
interface Dialogue {
  dialogue_id: string;
  turns: Turn[];
}

/** Keeps the case style of what it replaces: all lower, all upper, or each word capitalised. */
function caseLike(found: string, invented: string): string {
  if (found === found.toLowerCase()) return invented.toLowerCase();
  if (found === found.toUpperCase()) return invented.toUpperCase();
  return invented.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The table of real strings to invented ones, longest first, built from MultiWOZ's databases. */
export function replacements(db: (name: string) => unknown[]): Array<[string, string]> {
  const next = rng(SEED + 1);
  const names = shuffle(FIRST.flatMap((a) => SECOND.map((b) => `${a} ${b}`)), next);
  const streets = shuffle(STREETS, next);
  const table = new Map<string, string>();
  let n = 0;
  let s = 0;
  for (const kind of ['attraction', 'hotel', 'restaurant', 'police']) {
    for (const row of db(kind) as Array<Record<string, unknown>>) {
      const name = String(row.name ?? '').toLowerCase().trim();
      if (name !== '' && !table.has(name)) {
        table.set(name, names[n++] ?? '');
        // "the varsity restaurant" is also typed "the varsity" or "varsity".
        const invented = table.get(name) ?? '';
        const bare = name.replace(/ (restaurant|hotel|guesthouse|guest house)$/, '');
        for (const alias of [bare, bare.replace(/^the /, '')]) if (alias.split(' ').length > 1 || alias.length > 5) table.set(alias, invented);
      }
      const address = String(row.address ?? '').toLowerCase().trim();
      if (address !== '' && !table.has(address)) {
        table.set(address, `${1 + Math.floor(next() * 120)} ${streets[s++ % streets.length] ?? ''}`);
      }
    }
  }
  const taxi = (db('taxi')[0] ?? {}) as { taxi_types?: string[] };
  (taxi.taxi_types ?? []).forEach((make, i) => table.set(make.toLowerCase(), BODIES[i % BODIES.length] ?? ''));
  for (const [real, invented] of Object.entries({ ...TOWNS, ...EXTRA })) table.set(real, invented);
  table.delete('');
  return [...table.entries()].sort((a, b) => b[0].length - a[0].length);
}

/** One utterance with every real name, address, phone number and postcode replaced. */
export function anonymise(text: string, table: ReadonlyArray<[string, string]>): string {
  let out = text;
  for (const [real, invented] of table) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escape(real)}(?![\\p{L}\\d])`, 'giu'), (found) => caseLike(found, invented));
  }
  // Zero-filled, the form the repository's fiction check accepts (prose-rewriter/test/fictional.ts).
  out = out.replace(/(?<!\d)01223\s?\d{6}(?!\d)/g, '01200000000');
  out = out.replace(/(?<!\d)07\d{3}\s?\d{6}(?!\d)/g, '07700000000');
  // Cambridge postcodes (cb2 1tt, CB21TT): no UK postcode starts with QX.
  out = out.replace(/\bcb(\s?\d{1,2})(\s?\d[a-z]{2})\b/gi, (m, a: string, b: string) => caseLike(m, `qx${a}${b}`));
  return out;
}

export interface SampledItem {
  id: string;
  kind: 'human';
  text: string;
  sentences: Array<{ text: string; slop: false; rules: [] }>;
}

/** The sample: one anonymised turn per dialogue, in seeded order, until `sentences` is reached. */
export function sample(dialogues: readonly Dialogue[], table: ReadonlyArray<[string, string]>, first: number, sentences: number): Array<SampledItem & { source: string }> {
  const next = rng(SEED);
  const order = shuffle([...dialogues].sort((a, b) => a.dialogue_id.localeCompare(b.dialogue_id)), next);
  const out: Array<SampledItem & { source: string }> = [];
  let count = 0;
  for (const d of order) {
    if (count >= sentences) break;
    const index = Math.floor(next() * d.turns.length);
    const turn = d.turns[index];
    if (turn === undefined) continue;
    const text = anonymise(turn.utterance.trim(), table);
    const spans = splitSentences(text);
    if (spans.length === 0) continue;
    out.push({
      id: `whatsapp-en-${String(first + out.length).padStart(2, '0')}`,
      kind: 'human',
      text,
      sentences: spans.map((sp) => ({ text: text.slice(sp.start, sp.end), slop: false, rules: [] })),
      source: `${d.dialogue_id} turn ${index}`,
    });
    count += spans.length;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, ...rest] = process.argv.slice(2);
  const flag = (name: string) => Number(rest[rest.indexOf(name) + 1]);
  const first = flag('--first');
  const sentences = flag('--sentences');
  if (dir === undefined || !Number.isInteger(first) || !Number.isInteger(sentences)) {
    process.stderr.write('Usage: node slop-lint/scripts/multiwoz-sample.ts <multiwoz folder> --first <n> --sentences <n>\n');
    process.exit(2);
  }
  const read = (path: string): unknown => JSON.parse(readFileSync(join(dir, path), 'utf8'));
  const dialogues = ['dialogues_001.json', 'dialogues_002.json'].flatMap((f) => read(`MultiWOZ_2.2/test/${f}`) as Dialogue[]);
  const table = replacements((name) => read(`db/${name}_db.json`) as unknown[]);
  const items = sample(dialogues, table, first, sentences);
  // The fixture schema has no field for the source, so it goes to stderr for the record.
  for (const { id, source } of items) process.stderr.write(`${id}: MultiWOZ_2.2 test ${source}\n`);
  process.stdout.write(`${JSON.stringify(items.map(({ source: _, ...item }) => item), null, 2)}\n`);
}
