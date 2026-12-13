/**
 * LLM06:2026 Unbounded Consumption. The README says unpriced usage enters the caps "at an upper
 * bound". The bound is the highest price in force in the price table. A registered model whose
 * price was not loaded, called through a call config (which the SQL trigger on llm_task_config
 * does not see), is counted at a cheaper model's price, although the registry holds its own list
 * price.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGateway } from '../src/gateway.ts';
import { BUILT_IN_REGISTRY } from '../src/models.ts';
import { fakeApi, fakeMessage, fakeUsage, jsonResponse, textBlock } from './helpers/fake-claude.ts';
import { fakeDeps, USER } from './helpers/fake-stores.ts';

describe('a call to a registered model with no price loaded', () => {
  it('enters the caps at no less than its registry list price', async () => {
    const api = fakeApi([() => jsonResponse(fakeMessage({ model: 'claude-fable-5-1', content: [textBlock('"ok"')], usage: fakeUsage({ input_tokens: 1000, output_tokens: 1000 }) }))]);
    const { deps, harness } = fakeDeps(api.client);
    // Only Sonnet's price is loaded (fixture: input 2, output 10 per million).
    harness.stores.prices.rows = harness.stores.prices.rows.filter((row) => (row as { model: string }).model === 'claude-sonnet-5-5');
    const gateway = createGateway(deps);

    const result = await gateway.structured(z.string(), {
      task: 'eval-run',
      userId: USER,
      promptVersion: 'eval@1',
      maxTokens: 1000,
      system: ['Fictional instructions'],
      messages: [{ role: 'user', content: 'Fictional case' }],
      config: { model: 'claude-fable-5-1', effort: 'medium' },
    });
    expect(result.meta.costUsd).toBeNull();

    const totals = (await harness.stores.usage.totalsForCaps({ dayStart: new Date(0), monthStart: new Date(0), userId: USER, jobId: null })) as { userDayBoundUsd: number };
    const list = BUILT_IN_REGISTRY.get('claude-fable-5-1')?.price;
    if (!list) throw new Error('fable-5-1 is a built-in entry');
    const atListPrice = (1000 * list.input + 1000 * list.output) / 1_000_000;
    // 1000 x 2 + 1000 x 10 = 0.012 at Sonnet's fixture price; fable-5-1 lists 10 and 50: 0.06.
    expect(totals.userDayBoundUsd).toBeGreaterThanOrEqual(atListPrice);
  });
});
