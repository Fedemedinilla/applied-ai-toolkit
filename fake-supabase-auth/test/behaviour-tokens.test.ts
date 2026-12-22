// The fake's /user and /logout verify the bearer token as Auth does (README, "Real signatures, real
// verification"): a token someone edited or did not sign must not pass as a user.
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createFakeSupabase, type FakeSupabase } from '../src/fake-auth.ts';

const clientFor = (fake: FakeSupabase) =>
  createClient(fake.url, fake.publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: fake.fetch },
  });

async function signIn(fake: FakeSupabase) {
  const client = clientFor(fake);
  await client.auth.signInWithOtp({ email: fake.user.email });
  const { data } = await client.auth.verifyOtp({ email: fake.user.email, token: fake.otpCode, type: 'email' });
  if (data.session === null) throw new Error('no session');
  return data.session;
}

const logout = (fake: FakeSupabase, token: string) =>
  fake.fetch(`${fake.url}/auth/v1/logout`, {
    method: 'POST',
    headers: { apikey: fake.publishableKey, authorization: `Bearer ${token}` },
  });

describe('a token the fake did not sign', () => {
  it('rejects a tampered ES256 token on /user and /logout, and keeps the session', async () => {
    const fake = await createFakeSupabase();
    fake.knobs.tamper = true;
    // The sub of the tampered token exists, so only the signature can turn it away.
    fake.users.set(fake.otherUserId, { id: fake.otherUserId, email: 'other@example.test' });
    const session = await signIn(fake);

    const { data, error } = await clientFor(fake).auth.getUser(session.access_token);
    expect(data.user).toBeNull();
    expect(error).toMatchObject({ status: 403, code: 'bad_jwt' });
    expect((await logout(fake, session.access_token)).status).toBe(403);

    fake.knobs.tamper = false;
    expect((await clientFor(fake).auth.refreshSession({ refresh_token: session.refresh_token })).error).toBeNull();
  });

  it('rejects an unsigned token that says alg "none"', async () => {
    const fake = await createFakeSupabase();
    const session = await signIn(fake);
    const [, payload] = session.access_token.split('.');
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');

    const { data, error } = await clientFor(fake).auth.getUser(`${header}.${payload}.`);
    expect(data.user).toBeNull();
    expect(error).toMatchObject({ status: 403, code: 'bad_jwt' });
  });
});
