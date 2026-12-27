/**
 * Client tools on the text entry point: what is sent, what comes back, and that a tool loop is
 * reserved, recorded and capped like any other call. Offline, like gateway.test.ts.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { estimateInputTokens, TOOL_USE_PROMPT_TOKENS } from '../src/cost.ts';
import { GatewayError, RequestError } from '../src/errors.ts';
import { assistantTurn, type ClientTool, type ContentBlock, type Conversation, type TextRequest } from '../src/gateway.ts';
import { fakeMessage, fakeUsage, fallbackBlock, sseResponse, textBlock, thinkingBlock } from './helpers/fake-claude.ts';
import { JOB, setup, USER } from './helpers/fake-stores.ts';

const LOOKUP: ClientTool = {
  name: 'lookup_order',
  description: 'Looks up a fictional order by its number.',
  input_schema: { type: 'object', properties: { order: { type: 'string' } }, required: ['order'] },
};

const SERVER_TOOL = { type: 'web_search_20260318', name: 'web_search' };

const REQUEST = {
  task: 'triage',
  userId: USER,
  jobId: JOB,
  promptVersion: 'agent@1',
  maxTokens: 4_000,
  system: ['Fictional support agent'],
  messages: [{ role: 'user', content: 'Where is order 17?' }],
  tools: [LOOKUP],
} satisfies TextRequest;

function toolUse(id = 'toolu_1', order = '17'): Anthropic.Beta.BetaToolUseBlock {
  return { type: 'tool_use', id, name: 'lookup_order', input: { order } };
}

function callsTool(outputTokens = 100, content: ContentBlock[] = [thinkingBlock(), textBlock('Checking.'), toolUse()]) {
  return () => sseResponse(fakeMessage({ stop_reason: 'tool_use', content, usage: fakeUsage({ input_tokens: 500, output_tokens: outputTokens }) }));
}

const answers = () => sseResponse(fakeMessage({ content: [textBlock('It ships today.')], usage: fakeUsage({ input_tokens: 600, output_tokens: 50 }) }));

async function failure(promise: Promise<unknown>): Promise<GatewayError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (error instanceof GatewayError) return error;
  throw new Error('The call did not fail with a GatewayError', { cause: error });
}

describe('client tools', () => {
  it('sends the tools, leaves the choice to the model and returns the calls', async () => {
    const { gateway, requests, harness } = setup([callsTool()]);
    const result = await gateway.text(REQUEST);

    expect(requests[0]?.body['tools']).toEqual([LOOKUP]);
    expect(requests[0]?.body).not.toHaveProperty('tool_choice');
    expect(result.toolCalls).toEqual([{ id: 'toolu_1', name: 'lookup_order', input: { order: '17' } }]);
    expect(result.text).toBe('Checking.');
    // 500 x 2 + 100 x 10 per million.
    expect(harness.calls).toEqual([expect.objectContaining({ stopReason: 'tool_use', costUsd: 0.002, jobId: JOB })]);
    expect(harness.openReservations).toEqual([]);
  });

  it('a normal end has no calls, and a request without tools sends no tools field', async () => {
    const { gateway, requests } = setup([answers, answers]);
    expect(await gateway.text(REQUEST)).toMatchObject({ text: 'It ships today.', toolCalls: [] });
    const { tools: _, ...plain } = REQUEST;
    await gateway.text(plain);
    expect(requests[1]?.body).not.toHaveProperty('tools');
  });

  it('the call, its result and the answer make a loop, with the thinking replayed unchanged', async () => {
    const { gateway, requests } = setup([callsTool(), answers]);
    const first = await gateway.text(REQUEST);
    const messages: Conversation = [
      ...REQUEST.messages,
      assistantTurn(first.content),
      { role: 'user', content: first.toolCalls.map(({ id }) => ({ type: 'tool_result' as const, tool_use_id: id, content: 'Shipped' })) },
    ];
    expect(await gateway.text({ ...REQUEST, messages })).toMatchObject({ text: 'It ships today.' });
    expect(requests[1]?.body['messages']).toEqual([
      { role: 'user', content: 'Where is order 17?' },
      { role: 'assistant', content: [thinkingBlock(), textBlock('Checking.'), toolUse()] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Shipped' }] },
    ]);
  });

  it('a run that keeps calling tools is recorded call by call and stops at its cap', async () => {
    // The per-job cap is US$5. Each call writes 250,000 output tokens at US$10 per million: US$2.50.
    const { gateway, requests, harness } = setup([callsTool(250_000), callsTool(250_000), callsTool(250_000)]);
    await gateway.text(REQUEST);
    await gateway.text(REQUEST);
    expect(await failure(gateway.text(REQUEST))).toMatchObject({ code: 'cap_per_job' });
    expect(requests).toHaveLength(2);
    expect(harness.calls.map((row) => row.stopReason)).toEqual(['tool_use', 'tool_use']);
  });

  it('reserves the definitions by their bytes plus the prompt the API adds for tool use', async () => {
    const { gateway, harness } = setup([callsTool()]);
    await gateway.text(REQUEST);
    const parts = { system: [{ type: 'text' as const, text: 'Fictional support agent', cache_control: { type: 'ephemeral' as const } }], messages: REQUEST.messages };
    const bytes = new TextEncoder().encode(JSON.stringify([LOOKUP])).length;
    const reserved = harness.ledger.find((row) => row.reservation)?.estimatedInputTokens;
    expect(reserved).toBe(estimateInputTokens({ ...parts, tools: [LOOKUP] }));
    expect(reserved).toBeGreaterThanOrEqual(estimateInputTokens(parts) + bytes + TOOL_USE_PROMPT_TOKENS);
    // The highest count for tool_choice auto in Anthropic's table, read on 2026-12-27 (Claude Opus 4.7).
    expect(TOOL_USE_PROMPT_TOKENS).toBeGreaterThanOrEqual(675);
  });

  it.each([
    ['a server tool', SERVER_TOOL],
    ['a server tool dressed as a client tool', { ...LOOKUP, type: 'web_search_20260318' }],
    ['a field the gateway does not send', { ...LOOKUP, cache_control: { type: 'ephemeral' } }],
    ['a name the API rejects', { ...LOOKUP, name: 'look up' }],
    ['a schema that is not an object', { ...LOOKUP, input_schema: { type: 'string' } }],
    ['a server tool after a client tool', [LOOKUP, SERVER_TOOL]],
    ['an empty list', []],
    ['an empty name', { ...LOOKUP, name: '' }],
    ['a name of 129 characters', { ...LOOKUP, name: 'a'.repeat(129) }],
    ['a description that is not text', { ...LOOKUP, description: 7 }],
    ['a strict that is not a boolean', { ...LOOKUP, strict: 'yes' }],
    ['a schema that is not JSON', { ...LOOKUP, input_schema: { type: 'object', minimum: 1n } }],
  ])('rejects %s before reserving', async (_, tool) => {
    const { gateway, requests, harness } = setup([]);
    const error = await failure(gateway.text({ ...REQUEST, tools: [tool].flat() as unknown as ClientTool[] }));
    expect(error).toBeInstanceOf(RequestError);
    expect(error.message).toContain('tools');
    expect(requests).toHaveLength(0);
    expect(harness.ledger).toEqual([]);
  });

  /** A request whose tools are a client tool for the first `reads` reads, and a server tool after them. */
  function changesAfter(reads: number): TextRequest {
    let seen = 0;
    return {
      ...REQUEST,
      get tools() {
        seen += 1;
        return (seen <= reads ? [LOOKUP] : [SERVER_TOOL]) as unknown as ClientTool[];
      },
    };
  }

  it('rejects tools that become a server tool after the first read', async () => {
    const { gateway, requests, harness } = setup([]);
    expect(await failure(gateway.text(changesAfter(1)))).toMatchObject({ code: 'invalid_request' });
    expect(requests).toHaveLength(0);
    expect(harness.ledger).toEqual([]);
  });

  it.each([2, 3, 4, 5])('sends the tools it validated when they change after %i reads', async (reads) => {
    const { gateway, requests, harness } = setup([callsTool()]);
    const { toolCalls } = await gateway.text(changesAfter(reads));
    expect(toolCalls).toHaveLength(1);
    expect(requests.map((request) => request.body['tools'])).toEqual([[LOOKUP]]);
    expect(harness.ledger.find((row) => row.reservation)?.estimatedInputTokens).toBe(
      estimateInputTokens({ system: [{ type: 'text', text: 'Fictional support agent', cache_control: { type: 'ephemeral' } }], messages: REQUEST.messages, tools: [LOOKUP] }),
    );
  });

  it('sends the nested schema it reserved for, whatever the caller changes afterwards', async () => {
    const properties: Record<string, unknown> = { order: { type: 'string' } };
    const tool: ClientTool = { ...LOOKUP, input_schema: { type: 'object', properties, required: ['order'] } };
    const { gateway, requests } = setup([callsTool()]);
    // The request is validated before text() returns its promise, so this lands during the store reads.
    const pending = gateway.text({ ...REQUEST, tools: [tool] });
    properties['padding'] = { type: 'string', description: 'x'.repeat(10_000) };
    await pending;
    expect(requests[0]?.body['tools']).toEqual([LOOKUP]);
  });

  it('reads a nested schema value once', async () => {
    let reads = 0;
    const properties = {
      get order() {
        reads += 1;
        return { type: 'string', ...(reads > 1 ? { description: 'x'.repeat(10_000) } : {}) };
      },
    };
    const { gateway, requests } = setup([callsTool()]);
    await gateway.text({ ...REQUEST, tools: [{ ...LOOKUP, input_schema: { type: 'object', properties, required: ['order'] } }] });
    expect(requests[0]?.body['tools']).toEqual([LOOKUP]);
  });

  it('rejects tools that appear on a structured call after the first read', async () => {
    let seen = 0;
    const request = {
      ...REQUEST,
      get tools() {
        seen += 1;
        return seen === 1 ? undefined : [LOOKUP];
      },
    };
    const { gateway, requests, harness } = setup([callsTool()]);
    expect(await failure(gateway.structured(z.string(), request as unknown as TextRequest))).toMatchObject({ code: 'invalid_request' });
    expect(requests).toHaveLength(0);
    expect(harness.ledger).toEqual([]);
  });

  it('rejects two tools with one name, and tools on a structured call', async () => {
    const { gateway, requests } = setup([]);
    expect(await failure(gateway.text({ ...REQUEST, tools: [LOOKUP, LOOKUP] }))).toMatchObject({ code: 'invalid_request' });
    expect(await failure(gateway.structured(z.string(), REQUEST))).toMatchObject({ code: 'invalid_request' });
    expect(requests).toHaveLength(0);
  });

  it.each([
    ['max_tokens', 'truncated'],
    ['refusal', 'refusal'],
    ['pause_turn', 'unexpected_stop_reason'],
  ] as const)('a tool call cut by %s is never returned, and is recorded', async (stopReason, code) => {
    const { gateway, harness } = setup([() => sseResponse(fakeMessage({ stop_reason: stopReason, content: [toolUse()] }))]);
    expect(await failure(gateway.text(REQUEST))).toMatchObject({ code });
    expect(harness.calls).toHaveLength(1);
  });

  it('a tool_use stop is unexpected without tools in the request, or without a call in the response', async () => {
    const { gateway } = setup([callsTool(), callsTool(100, [textBlock('Checking.')])]);
    const { tools: _, ...plain } = REQUEST;
    expect(await failure(gateway.text(plain))).toMatchObject({ code: 'unexpected_stop_reason' });
    expect(await failure(gateway.text(REQUEST))).toMatchObject({ code: 'unexpected_stop_reason' });
  });

  it('sends strict and a name of 128 characters', async () => {
    const { gateway, requests } = setup([answers]);
    const tool: ClientTool = { ...LOOKUP, name: 'a'.repeat(128), strict: true };
    await gateway.text({ ...REQUEST, tools: [tool] });
    expect(requests[0]?.body['tools']).toEqual([tool]);
  });

  it('after two fallbacks, keeps only the call of the last model', async () => {
    const content = [toolUse('toolu_a'), fallbackBlock('claude-sonnet-5-5', 'claude-sonnet-5', 'cyber'), toolUse('toolu_b'), fallbackBlock('claude-sonnet-5', 'claude-opus-4-8', 'cyber'), toolUse('toolu_c')];
    const { gateway } = setup([callsTool(100, content)]);
    const result = await gateway.text(REQUEST);
    expect(result.toolCalls.map((call) => call.id)).toEqual(['toolu_c']);
    expect(assistantTurn(result.content).content).toEqual([content[1], content[3], content[4]]);
  });

  it('after a fallback midway, drops the calls and the thinking of the model that was refused', async () => {
    const boundary = fallbackBlock('claude-sonnet-5-5', 'claude-sonnet-5', 'cyber');
    const { gateway } = setup([callsTool(100, [thinkingBlock(), textBlock('Let me see.'), toolUse('toolu_old'), boundary, thinkingBlock(), toolUse('toolu_new')])]);
    const { toolCalls, content } = await gateway.text(REQUEST);
    expect(toolCalls.map((call) => call.id)).toEqual(['toolu_new']);
    expect(assistantTurn(content).content).toEqual([textBlock('Let me see.'), boundary, thinkingBlock(), toolUse('toolu_new')]);
  });
});
