// What a browser or an odd client really sends, and what each email does with markup typed into a
// field that is not the message.

import { describe, expect, it } from 'vitest';
import { createContactHandler, resendTransport, type ContactConfig } from '../src/index.ts';
import { FAKE_KEY, fakeResend } from './helpers/fake-resend.ts';

const SITE = 'https://studio.example';

function setup(over: Partial<ContactConfig> = {}) {
  const resend = fakeResend();
  const handler = createContactHandler({
    to: 'owner@studio.example',
    from: 'Example Studio <hello@studio.example>',
    publicAddress: 'hello@studio.example',
    siteName: 'Example Studio',
    homeUrl: { en: '/', es: '/es/' },
    transport: resendTransport({ apiKey: FAKE_KEY, baseUrl: 'https://resend.test', fetch: resend.fetch }),
    ...over,
  });
  return { resend, handler };
}

const FIELDS = { full_name: 'Ana', reply_email: 'ana@visitor.example', body: 'Hello there.' };
const post = (type: string, body: string | null) => new Request(`${SITE}/api/contact`, { method: 'POST', headers: { 'content-type': type, origin: SITE }, body });
const from = { clientAddress: '198.51.100.30' };

describe('content types as clients send them', () => {
  it.each([
    ['application/json; charset=utf-8', JSON.stringify(FIELDS)],
    ['application/x-www-form-urlencoded; charset=UTF-8', new URLSearchParams(FIELDS).toString()],
    ['Application/JSON', JSON.stringify(FIELDS)],
  ])('%s is accepted', async (type, body) => {
    const s = setup();
    expect((await s.handler(post(type, body), from)).status).toBe(200);
    expect(s.resend.sent).toHaveLength(2);
  });
});

describe('a body with nothing readable in it gets 400, not an exception', () => {
  it.each([
    ['a JSON post with no body', 'application/json', null],
    ['a multipart post that is not one', 'multipart/form-data; boundary=xyz', 'not multipart'],
    ['a multipart post with no boundary', 'multipart/form-data', 'not multipart'],
  ])('%s', async (_name, type, body) => {
    const s = setup();
    expect((await s.handler(post(type, body), from)).status).toBe(400);
    expect(s.resend.calls).toHaveLength(0);
  });
});

describe('the language of the page', () => {
  it('follows the lang field over defaultLang, in both directions', async () => {
    const s = setup({ defaultLang: 'es' });
    const pageFor = async (lang: string) => (await s.handler(post('application/x-www-form-urlencoded', new URLSearchParams({ ...FIELDS, lang }).toString()), from)).text();
    expect(await pageFor('en')).toContain('<html lang="en">');
    expect(await pageFor('es')).toContain('<html lang="es">');
  });
});

describe('markup typed into a field reaches neither email as markup', () => {
  it('escapes the name, the phone and the page in the notice', async () => {
    const s = setup();
    await s.handler(post('application/json', JSON.stringify({ ...FIELDS, full_name: '<b>Ana</b>', phone: '<i>555</i>', page: '<u>home</u>' })), from);
    const notice = s.resend.sent[0];
    expect(notice?.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(notice?.html).toContain('&lt;i&gt;555&lt;/i&gt;');
    expect(notice?.html).toContain('&lt;u&gt;home&lt;/u&gt;');
    expect(notice?.html).not.toMatch(/<[biu]>/u);
  });

  it('escapes the greeting and the site name in the acknowledgment', async () => {
    const s = setup({ siteName: 'Ana & <Co>' });
    await s.handler(post('application/json', JSON.stringify({ ...FIELDS, full_name: '<img src=x onerror=alert(1)>' })), from);
    const ack = s.resend.sent[1];
    expect(ack?.html).toContain('Hi &lt;img src=x onerror=alert(1)&gt;,');
    expect(ack?.html).toContain('Ana &amp; &lt;Co&gt;');
    expect(ack?.html).not.toMatch(/<img|<Co>/u);
  });
});
