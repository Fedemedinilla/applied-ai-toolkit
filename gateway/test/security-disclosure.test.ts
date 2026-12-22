/**
 * LLM02:2026 Sensitive Information Disclosure. What a call may let out besides the request itself.
 * The README promises "Nothing from the conversation in errors or logs", and the client pins what
 * the SDK would take from the environment. The SDK has two outlets of its own: it prints what it
 * cannot parse, and it sends the application's trace context as request headers.
 */
import Anthropic from '@anthropic-ai/sdk';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GatewayRequest } from '../src/gateway.ts';
import { fakeApi, fakeMessage, jsonResponse, REQUEST_ID, sseResponse, textBlock } from './helpers/fake-claude.ts';
import { setup, USER } from './helpers/fake-stores.ts';

const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** It takes a relay or a fault upstream that damages the answer; the answer is what would leak. */
describe('a 200 the SDK cannot parse', () => {
  const request = {
    task: 'triage',
    userId: USER,
    promptVersion: 'triage@1',
    maxTokens: 1_000,
    system: ['Instructions'],
    messages: [{ role: 'user', content: 'Fictional ticket' }],
  } satisfies GatewayRequest;
  const output = 'ana@example.test owes 1200';

  it('a stream event that is not JSON: its text reaches neither the console nor the error', async () => {
    const printed: unknown[] = [];
    for (const level of ['error', 'warn', 'info', 'debug', 'log'] as const) vi.spyOn(console, level).mockImplementation((...args) => void printed.push(args));
    const { gateway } = setup([
      async () => {
        const whole = await sseResponse(fakeMessage({ content: [textBlock(output)] })).text();
        // The first piece of text loses its closing braces on the way.
        return new Response(whole.replace(/("text":"ana@[^"]*")\}\}/, '$1'), { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': REQUEST_ID } });
      },
    ]);
    const error = await settle(gateway.text(request));
    expect(error).toMatchObject({ name: 'ApiError', code: 'sdk_error' });
    expect(inspect(error, { depth: 10 })).not.toContain('ana@');
    expect(inspect(printed, { depth: 10 })).not.toContain('ana@');
    // The line still says that something did not parse.
    expect(printed.length).toBeGreaterThan(0);
  });

  it('a body that is not JSON: its text does not reach the error, and the call counts as possibly billed', async () => {
    const { gateway, harness } = setup([() => new Response(output, { status: 200, headers: { 'content-type': 'application/json', 'request-id': REQUEST_ID } })]);
    const error = await settle(gateway.structured(z.string(), request));
    expect(error).toMatchObject({ name: 'ApiError', code: 'sdk_error' });
    expect(inspect(error, { depth: 10 })).not.toContain('ana@');
    expect(harness.calls[0]).toMatchObject({ incomplete: true, costUsd: null });
  });
});

/**
 * W3C baggage holds whatever the application put there, often a user's email or a tenant. The
 * SDK reads every registered provider and propagator from the global that all copies of
 * @opentelemetry/api share, so the test stubs that global and needs no package.
 */
describe('the trace context of an application that registers OpenTelemetry', () => {
  const spanContext = { traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', traceFlags: 1 };
  const context = { getValue: () => undefined, setValue: () => context, deleteValue: () => context };
  const span = new Proxy({}, { get: (_target, name) => (name === 'spanContext' ? () => spanContext : name === 'isRecording' ? () => true : () => span) });

  function registerOpenTelemetry(): void {
    vi.stubGlobal(Symbol.for('opentelemetry.js.api.1'), {
      context: { active: () => context, with: (_context: unknown, run: () => unknown) => run() },
      trace: { getTracer: () => ({ startSpan: () => span }) },
      propagation: {
        // What the W3C propagators write for the active context.
        inject(_context: unknown, carrier: Record<string, string>) {
          carrier['traceparent'] = `00-${spanContext.traceId}-${spanContext.spanId}-01`;
          carrier['baggage'] = 'user.email=ana%40example.test,tenant=acme';
        },
      },
    });
  }

  const ping = (client: Anthropic) => client.beta.messages.create({ model: 'claude-sonnet-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'x' }] });
  const traceHeaders = (headers: Headers | undefined) => ({ baggage: headers?.get('baggage'), traceparent: headers?.get('traceparent') });

  it('does not travel to the API', async () => {
    registerOpenTelemetry();
    const { client, requests } = fakeApi([() => jsonResponse(fakeMessage())]);
    await ping(client);
    expect(requests).toHaveLength(1);
    expect(traceHeaders(requests[0]?.headers)).toEqual({ baggage: null, traceparent: null });
  });

  it('would travel with an option that leaves propagation out, so the stub above is one the SDK reads', async () => {
    registerOpenTelemetry();
    let sent: Headers | undefined;
    const client = new Anthropic({
      apiKey: 'sk-fake',
      openTelemetry: { traces: { contentMode: 'metadata_only' } },
      fetch: (_url, init) => {
        sent = new Headers(init?.headers);
        return Promise.resolve(jsonResponse(fakeMessage()));
      },
    });
    await ping(client);
    expect(traceHeaders(sent)).toEqual({ baggage: 'user.email=ana%40example.test,tenant=acme', traceparent: expect.stringContaining(spanContext.traceId) });
  });
});
