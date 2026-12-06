// The server's request handler: POST ./api/assistant goes to the grounded-assistant handler, and
// without a key it answers 503 with no model call. Framework-free, so serve.ts and the tests drive
// the same function.

import { createAssistantHandler, type TurnLimit } from '../../../grounded-assistant/src/index.ts';
import { createSalonModel, type ModelOptions } from './model.ts';

export interface AppOptions {
  readonly apiKey: string | null;
  readonly historySecret: string;
  readonly fetch?: ModelOptions['fetch'];
  readonly now?: () => Date;
  readonly monthlyCapUsd?: number;
  readonly log?: (line: string) => void;
  /** Per-IP valid turns per minute, counted as the limiter below counts them. Default 12, the source's figure. */
  readonly perMinute?: number;
}

/**
 * Turns per IP in the last minute. `take` counts a turn the handler found valid, right before the
 * model call, and refuses one past `max` without counting it. `over` only reads, so the handler
 * can refuse a client already over its limit before reading the body. A request refused as broken
 * JSON, a bad history or a turn past the conversation limit counts nothing. One process only, at
 * most 10,000 addresses.
 */
export function perMinuteLimiter(max: number, now: () => number): TurnLimit {
  const hits = new Map<string, number[]>();
  const recent = (ip: string, t: number) => (hits.get(ip) ?? []).filter((x) => t - x < 60_000);
  return {
    over: (ip) => recent(ip, now()).length >= max,
    take: (ip) => {
      const t = now();
      const kept = recent(ip, t);
      const over = kept.length >= max;
      if (!over) kept.push(t);
      // Re-inserted so the Map's order is least recently seen first, and the eviction below drops
      // an idle address, not an active one.
      hits.delete(ip);
      hits.set(ip, kept);
      if (hits.size > 10_000) hits.delete(hits.keys().next().value ?? '');
      return !over;
    },
  };
}

export function createApp(options: AppOptions): (request: Request, clientAddress: string) => Promise<Response> {
  const now = options.now ?? (() => new Date());
  const unavailable = () =>
    new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const model = options.apiKey
    ? createSalonModel({
        apiKey: options.apiKey,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.monthlyCapUsd !== undefined ? { monthlyCapUsd: options.monthlyCapUsd } : {}),
        ...(options.log ? { log: options.log } : {}),
        clock: { now, monotonicMs: () => performance.now() },
      })
    : null;
  const handler = model
    ? createAssistantHandler({
        historySecret: options.historySecret,
        propose: model.propose,
        now,
        limit: perMinuteLimiter(options.perMinute ?? 12, () => now().getTime()),
      })
    : null;

  return async (request, clientAddress) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/api/health')) return new Response(JSON.stringify({ ok: handler !== null }), { status: handler ? 200 : 503, headers: { 'content-type': 'application/json' } });
    if (!path.endsWith('/api/assistant')) return new Response(null, { status: 404 });
    return handler ? handler(request, { clientAddress }) : unavailable();
  };
}
