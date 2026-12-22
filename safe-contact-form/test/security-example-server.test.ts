// examples/serve.ts can hold a mail provider key, and people copy it as a first server. One request
// must not end the process, and a page of another site must not send mail through it. The server
// runs as its own process here: a throw in its request listener is what has to be seen.

import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

let child: ChildProcess;
let port = 0;
let output = '';
let errors = '';

beforeAll(async () => {
  // PORT=0 asks for a free port. The address comes from the line the server prints.
  child = spawn(process.execPath, [fileURLToPath(new URL('../examples/serve.ts', import.meta.url)), '--print-mail'], { env: { PATH: process.env['PATH'] ?? '', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (errors += d.toString()));
  await Promise.race([once(child.stdout!, 'data'), once(child, 'exit')]);
  port = Number(/127\.0\.0\.1:(\d+)/.exec(output)?.[1]);
  if (!port) throw new Error(`the server did not start: ${errors}`);
});
afterAll(() => {
  child?.kill();
});

/** The status line for raw bytes, or '' when the connection closes with no answer. */
const raw = (head: string, body = ''): Promise<string> =>
  new Promise((done) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(`${head.replaceAll('PORT', String(port))}\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`));
    let text = '';
    socket.on('data', (d: Buffer) => (text += d.toString('latin1')));
    socket.on('error', () => undefined);
    socket.on('close', () => done(text.split('\r\n')[0] ?? ''));
  });

const FORM = '{"full_name":"Ana","reply_email":"someone-else@mailbox.example","body":"Hello there."}';

it('serves the form, and prints the mails of a submit from its own page', async () => {
  expect(await raw('GET / HTTP/1.1\r\nHost: 127.0.0.1:PORT')).toBe('HTTP/1.1 200 OK');
  expect(await raw('POST /api/contact HTTP/1.1\r\nHost: localhost:PORT\r\nOrigin: http://localhost:PORT\r\nContent-Type: application/json', FORM)).toBe('HTTP/1.1 200 OK');
  expect(output).toContain('someone-else@mailbox.example');
});

it('refuses a site whose domain resolves to 127.0.0.1: its page would be same-origin', async () => {
  output = '';
  expect(await raw('POST /api/contact HTTP/1.1\r\nHost: rebind.example:PORT\r\nOrigin: http://rebind.example:PORT\r\nContent-Type: application/json', FORM)).toBe('HTTP/1.1 403 Forbidden');
  expect(output).toBe('');
});

it.each(['//[/', 'http://['])('answers 400 to the target %s, which the URL parser rejects, and keeps serving', async (target) => {
  expect(await raw(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:PORT`)).toBe('HTTP/1.1 400 Bad Request');
  expect(await raw('GET / HTTP/1.1\r\nHost: 127.0.0.1:PORT')).toBe('HTTP/1.1 200 OK');
  expect([errors, child.exitCode]).toEqual(['', null]);
});

it('refuses a target that names another host, which would make the origin of that page its own', async () => {
  output = '';
  const form = 'full_name=Ana&reply_email=someone-else%40mailbox.example&body=Hello+there.';
  for (const target of ['//evil.example/api/contact', 'http://evil.example/api/contact']) {
    expect(await raw(`POST ${target} HTTP/1.1\r\nHost: 127.0.0.1:PORT\r\nOrigin: http://evil.example\r\nContent-Type: application/x-www-form-urlencoded`, form)).toBe('HTTP/1.1 400 Bad Request');
  }
  expect(output).toBe('');
});
