// The server's request handler: POST ./api/assistant goes to the grounded-assistant handler, and
// without a key it answers 503 with no model call. Framework-free, so serve.ts and the tests drive
// the same function.

import { isIPv6 } from 'node:net';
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
    over: (address) => recent(lineOf(address), now()).length >= max,
    take: (address) => {
      const ip = lineOf(address);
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

/**
 * The key an address is counted under. One home or phone line usually holds a whole IPv6 /64 and can
 * send each request from a new address in it, so IPv6 is counted by its /64. An IPv4-mapped address
 * (::ffff:192.0.2.1) is its IPv4. Anything else is its own key.
 */
function lineOf(address: string): string {
  if (!isIPv6(address)) return address;
  // The URL parser writes every form of an address one way: hexadecimal, lowercase, "::" for zeros.
  const ip = new URL(`http://[${address.replace(/%.*/, '')}]`).hostname.slice(1, -1);
  const v4 = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip)?.slice(1).map((g) => Number.parseInt(g, 16));
  if (v4) return v4.map((g) => `${g >> 8}.${g & 255}`).join('.');
  const [head = [], tail = []] = ip.split('::').map((part) => (part ? part.split(':') : []));
  return `${[...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail].slice(0, 4).join(':')}::/64`;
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
