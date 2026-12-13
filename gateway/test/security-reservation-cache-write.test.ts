/**
 * LLM06:2026 Unbounded Consumption. The README says a reservation is the call's worst case: the
 * estimated input plus max_tokens of output "at the highest price in force for each token type",
 * and that the estimate (UTF-8 bytes) never undercounts text because a text token is at least one
 * byte. The input part is valued at the input price only. The gateway sends every system block
 * with cache_control, so those tokens are billed as 5-minute cache writes (1.25x input), and a
 * caller's 1-hour breakpoint bills them at 2x. Within the README's own bound (tokens <= bytes),
 * a call can settle above the reservation the caps held for it while it was in flight.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fakeMessage, fakeUsage, jsonResponse, textBlock } from './helpers/fake-claude.ts';
import { setup, USER } from './helpers/fake-stores.ts';

const SYSTEM_TEXT = 'x'.repeat(40_000);
const MAX_TOKENS = 1_000;

describe('the reservation of a call whose system prompt is written to the cache', () => {
  it('is at least what the call settles at, for usage within tokens <= bytes', async () => {
    let reservedUsd: number | null = null;
    const { gateway, harness } = setup([
      async () => {
        // While the call is in flight, the only uncosted row is its open reservation.
        const totals = (await harness.stores.usage.totalsForCaps({ dayStart: new Date(0), monthStart: new Date(0), userId: USER, jobId: null })) as { userDayBoundUsd: number };
        reservedUsd = totals.userDayBoundUsd;
        return jsonResponse(
          fakeMessage({
            model: 'claude-fable-5-1',
            content: [textBlock('"ok"')],
            // Every system byte as one token written to the 5-minute cache, the full output.
            usage: fakeUsage({
              input_tokens: 20,
              cache_creation_input_tokens: SYSTEM_TEXT.length,
              cache_creation: { ephemeral_5m_input_tokens: SYSTEM_TEXT.length, ephemeral_1h_input_tokens: 0 },
              output_tokens: MAX_TOKENS,
            }),
          }),
        );
      },
    ]);
    const result = await gateway.structured(z.string(), {
      task: 'extract',
      userId: USER,
      promptVersion: 'extract@1',
      maxTokens: MAX_TOKENS,
      system: [SYSTEM_TEXT],
      messages: [{ role: 'user', content: 'Fictional ticket' }],
    });
    // Fixture prices of claude-fable-5-1, the highest in force: input 10, cache write 5m 12.5, output 50.
    expect(result.meta.costUsd).toBe(0.5502);
    expect(reservedUsd).not.toBeNull();
    expect(reservedUsd ?? 0).toBeGreaterThanOrEqual(result.meta.costUsd ?? Infinity);
  });
});
