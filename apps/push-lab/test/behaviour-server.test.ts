// Holds what the README says of server/serve.ts, run as a person runs it: with no HOST it can be
// reached on 127.0.0.1 only, and it signs with the keys in its environment. The keys are generated
// for the test and nothing is pushed.

import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { generateVapidPair } from '../server/vapid.ts';

let child: ChildProcess | null = null;
afterEach(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  child = null;
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Whether something accepts a connection there within a second. */
function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 1000 });
    const done = (answer: boolean) => () => {
      socket.destroy();
      resolve(answer);
    };
    socket.once('connect', done(true)).once('error', done(false)).once('timeout', done(false));
  });
}

describe('serve.ts', () => {
  it('listens on 127.0.0.1 by default and signs with the keys in its environment', async () => {
    const port = await freePort();
    const pair = generateVapidPair();
    child = spawn(process.execPath, [fileURLToPath(new URL('../server/serve.ts', import.meta.url))], {
      env: {
        PATH: process.env['PATH'] ?? '',
        PORT: String(port),
        PUSH_LAB_VAPID_PUBLIC_KEY: pair.publicKey,
        PUSH_LAB_VAPID_PRIVATE_KEY: pair.privateKey,
        PUSH_LAB_VAPID_SUBJECT: 'mailto:lab@example.test',
      },
    });
    let output = '';
    await new Promise<void>((resolve, reject) => {
      child?.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (output.includes('VAPID keys')) resolve();
      });
      child?.on('exit', (code) => reject(new Error(`serve.ts exited with ${code}`)));
    });
    // 127.0.0.2 is another address of this machine: a server on every interface answers there too.
    expect([await reachable('127.0.0.1', port), await reachable('127.0.0.2', port)]).toEqual([true, false]);
    const diagnosis = (await (await fetch(`http://127.0.0.1:${port}/api/diagnose`)).json()) as { ready: boolean; problems: string[] };
    expect([diagnosis.ready, diagnosis.problems]).toEqual([true, ['no_subscriptions']]);
  }, 30_000);
});
