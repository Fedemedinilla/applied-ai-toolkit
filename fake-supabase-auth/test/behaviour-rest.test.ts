// What the README promises of the PostgREST side: unsupported is an error and not a plausible
// answer, .single() wants exactly one row, and the gateway key is checked before PostgREST.
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createFakeSupabase } from '../src/fake-auth.ts';
import { restTables } from '../src/rest.ts';

const NOTES = [
  { id: 1, title: 'First note' },
  { id: 2, title: 'Second note' },
];

async function setup(key?: string) {
  const fake = await createFakeSupabase();
  fake.knobs.rest = restTables({ notes: NOTES });
  const client = createClient(fake.url, key ?? fake.publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: fake.fetch },
  });
  return { fake, client };
}

describe('restTables', () => {
  it('answers 501 not_in_fake to an insert, an update, an upsert and a delete', async () => {
    const { client } = await setup();
    const refused = { data: null, status: 501, error: { code: 'not_in_fake' } };
    expect(await client.from('notes').insert({ id: 3, title: 'x' })).toMatchObject(refused);
    expect(await client.from('notes').upsert({ id: 1, title: 'x' })).toMatchObject(refused);
    expect(await client.from('notes').update({ title: 'x' }).eq('id', 1)).toMatchObject(refused);
    expect(await client.from('notes').delete().eq('id', 1)).toMatchObject(refused);
  });

  it('gives single() PGRST116 when more than one row matches', async () => {
    const { client } = await setup();
    expect(await client.from('notes').select('id').single()).toMatchObject({ data: null, status: 406, error: { code: 'PGRST116' } });
  });

  it.each(['-1', '1.5', '', '1e1'])('answers 501 to the limit "%s", which is not a whole number', async (limit) => {
    const { fake } = await setup();
    const response = await fake.fetch(`${fake.url}/rest/v1/notes?limit=${limit}`, { headers: { apikey: fake.publishableKey } });
    expect(response.status).toBe(501);
  });
});

describe('the gateway key', () => {
  it('refuses a PostgREST read with another apikey before the handler sees it', async () => {
    const { fake, client } = await setup('sb_publishable_wrong');
    let handled = 0;
    fake.knobs.rest = () => {
      handled++;
      return Response.json(NOTES);
    };
    expect(await client.from('notes').select('*')).toMatchObject({ data: null, status: 401 });
    expect(handled).toBe(0);
  });
});
