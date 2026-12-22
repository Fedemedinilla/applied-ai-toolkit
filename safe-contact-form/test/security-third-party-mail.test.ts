// The acknowledgment goes to an address the visitor typed, with text the visitor typed, signed by
// the site's domain. So it must carry no address of a site, and one client must not be able to
// send more of them than the limit says.

import { describe, expect, it } from 'vitest';
import { createContactHandler, greeting, quote, resendTransport, stripLinks } from '../src/index.ts';
import { FAKE_KEY, fakeResend } from './helpers/fake-resend.ts';

const NOW = Date.UTC(2026, 10, 4, 15, 0, 0);
const THIRD_PARTY = 'someone-else@mailbox.example';

function setup() {
  const resend = fakeResend();
  const handler = createContactHandler({
    to: 'owner@studio.example',
    from: 'Example Studio <hello@studio.example>',
    publicAddress: 'hello@studio.example',
    siteName: 'Example Studio',
    homeUrl: { en: '/', es: '/es/' },
    transport: resendTransport({ apiKey: FAKE_KEY, baseUrl: 'https://resend.test', fetch: resend.fetch }),
    now: () => NOW,
  });
  const submit = (clientAddress: string, message = 'Hello, this is a message.') =>
    handler(
      new Request('https://studio.example/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://studio.example' },
        body: JSON.stringify({ full_name: 'Ana', reply_email: THIRD_PARTY, body: message, page: 'home', lang: 'en', rendered_at: String(NOW - 60_000) }),
      }),
      { clientAddress },
    );
  return { submit, toThirdParty: () => resend.sent.filter((m) => m.to === THIRD_PARTY) };
}

describe('a URL right after an underscore, a digit or another letter', () => {
  it.each(['_http://203.0.113.7/login', '1http://203.0.113.7/login', '_https://[2001:db8::1]/x', '__https://203.0.113.7:8443/a_b', 'éhttp://203.0.113.7/login'])('is removed from the quote and the greeting: %s', (url) => {
    expect(stripLinks(`see ${url} now`, '[x]')).not.toMatch(/:\/\/|203|2001/);
    expect(quote(`see ${url} now`, 300, '[x]')).not.toMatch(/:\/\/|203|2001/);
    expect(greeting(url, 60, 'there')).not.toMatch(/:\/\/|203|2001/);
  });

  it('does not reach a third party in either part of the acknowledgment', async () => {
    const { submit, toThirdParty } = setup();
    expect((await submit('198.51.100.9', 'Your account is on hold. Confirm it today at _http://203.0.113.7/login_')).status).toBe(200);
    const [ack] = toThirdParty();
    expect(ack?.text).toContain('Your account is on hold.');
    expect(ack?.text).not.toContain('203.0.113.7');
    expect(ack?.html).not.toContain('203.0.113.7');
  });

  it('text with a colon or a slash and no scheme stays', () => {
    expect(stripLinks('Hours: 9/18, and/or by phone: 11//12', '[x]')).toBe('Hours: 9/18, and/or by phone: 11//12');
  });
});

describe('the limit on accepted sends', () => {
  async function statuses(addresses: string[]): Promise<{ answers: number[]; mails: number }> {
    const { submit, toThirdParty } = setup();
    const answers: number[] = [];
    for (const address of addresses) answers.push((await submit(address)).status);
    return { answers, mails: toThirdParty().length };
  }

  it('one IPv6 /64, which one line usually holds whole, is one client', async () => {
    const { answers, mails } = await statuses(['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:DB8:1:2:0:0:0:3', '2001:db8:1:2:ffff:1:1:1', '2001:db8:1:2::5%eth0', '2001:db8:1:2::6', '2001:db8:1:2::7']);
    expect(answers).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(mails).toBe(5);
  });

  it('two /64 are two clients', async () => {
    const { answers } = await statuses([...Array.from({ length: 5 }, (_, i) => `2001:db8:1:2::${i}`), '2001:db8:1:3::1', '2001:db8:0:2::1']);
    expect(answers).toEqual(Array(7).fill(200));
  });

  it('an IPv4 address is the same client in its IPv6-mapped form, and no other', async () => {
    const { answers } = await statuses(['198.51.100.7', '::ffff:198.51.100.7', '198.51.100.7', '::FFFF:c633:6407', '198.51.100.7', '::ffff:198.51.100.7', '::ffff:198.51.100.8']);
    expect(answers).toEqual([200, 200, 200, 200, 200, 429, 200]);
  });

  it('an address with a port, or a text that is no address, is a client of its own', async () => {
    const { answers } = await statuses([...Array<string>(5).fill('198.51.100.7:4711'), '198.51.100.7:4711', 'unknown:x']);
    expect(answers).toEqual([200, 200, 200, 200, 200, 429, 200]);
  });
});

describe('a URL with an invisible character in it', () => {
  it.each(['http://\uFEFF203.0.113.7/login', 'http:\u200B//203.0.113.7/login', 'http:/\u2060/203.0.113.7/login', 'ht\u00ADtp://203.0.113.7/login', 'http://\u200D203.0.113.7/login', 'site.\u200Bexample/203'])('is removed from the quote and the greeting: %j', (url) => {
    expect(stripLinks(`see ${url} now`, '[x]')).toBe('see [x] now');
    expect(quote(`see ${url} now`, 300, '[x]')).toBe('see [x] now');
    expect(greeting(url, 60, 'there')).toBe('there');
  });

  it('text with no link keeps the joiners of its emoji and its Persian', () => {
    const text = 'Thanks \u{1F469}\u200D\u{1F4BB}\uFE0F, \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645';
    expect(stripLinks(text, '[x]')).toBe(text);
  });
});

it('one /64 with zeros in it is one client, wherever its addresses are shortened', async () => {
  const { submit } = setup();
  const answers: number[] = [];
  for (const address of ['2001:db8::1', '2001:db8::2', '2001:db8::ffff:1:1:1', '2001:db8::1:0:0:1', '2001:db8:0:0:5::1', '2001:db8::6']) answers.push((await submit(address)).status);
  expect(answers).toEqual([200, 200, 200, 200, 200, 429]);
});
