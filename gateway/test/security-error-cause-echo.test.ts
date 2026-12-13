/**
 * LLM02:2026 Sensitive Information Disclosure. The README says errors never carry the API's error
 * message, "which can echo the request". ApiError keeps the SDK error, API message included, in
 * `cause`, and console.error and util.inspect print the cause chain.
 */
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError, GatewayError } from '../src/errors.ts';
import { REQUEST_ID } from './helpers/fake-claude.ts';
import { setup, USER } from './helpers/fake-stores.ts';

const PROMPT_MARKER = 'FICTIONAL-PATIENT-NOTE-7f3a';

/** A 400 whose message quotes part of the request, as the README says the API can do. */
function echoingBadRequest(): Response {
  const body = { type: 'error', error: { type: 'invalid_request_error', message: `messages.0.content: "${PROMPT_MARKER}" is not valid` }, request_id: REQUEST_ID };
  return new Response(JSON.stringify(body), { status: 400, headers: { 'content-type': 'application/json', 'request-id': REQUEST_ID } });
}

describe('an API error that echoes the request', () => {
  it('leaves nothing of the conversation in the ApiError as a logger prints it', async () => {
    const { gateway } = setup([() => echoingBadRequest()]);
    let caught: unknown = null;
    try {
      await gateway.structured(z.string(), {
        task: 'triage',
        userId: USER,
        promptVersion: 'triage@1',
        maxTokens: 1000,
        system: ['Fictional system prompt'],
        messages: [{ role: 'user', content: PROMPT_MARKER }],
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught instanceof GatewayError ? caught.code : null).toBe('bad_request');
    // What console.error(error) writes.
    expect(inspect(caught)).not.toContain(PROMPT_MARKER);
  });
});
