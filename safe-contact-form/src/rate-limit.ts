/**
 * A per-key sliding window that counts only the attempts it let through.
 *
 * The source's first limiter stored refused attempts too. Every retry that its "try again in a
 * few minutes" page invited pushed the window forward, so a person who kept trying stayed blocked
 * for as long as they kept trying. Here a refusal leaves no trace.
 *
 * It lives in one process. On serverless each warm instance starts with an empty map, so it is a
 * ceiling for a script pushing one pipe, not a hard defence; the trap field and the clock come
 * first.
 */
export interface RateLimit {
  readonly max: number;
  readonly windowMs: number;
}

export interface Limiter {
  /** True when `key` already had `max` accepted attempts in the window; otherwise counts this one. */
  (key: string): boolean;
  /** Gives back the last attempt counted for `key`, for an attempt that did not go through. */
  readonly refund: (key: string) => void;
}

/** Returns `limited(key)`: true when `key` already had `max` accepted attempts in the window. `limited.refund(key)` undoes the last one. */
export function createLimiter({ max, windowMs }: RateLimit, now: () => number, maxKeys = 10_000): Limiter {
  if (!Number.isInteger(max) || max < 1) throw new Error('safe-contact-form: rateLimit.max must be a positive integer');
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('safe-contact-form: rateLimit.windowMs must be positive');
  const hits = new Map<string, number[]>();
  const limited = (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    const refused = recent.length >= max;
    if (!refused) recent.push(t);
    // Re-inserted so the map stays ordered by last use; the oldest key goes first when full.
    hits.delete(key);
    hits.set(key, recent);
    if (refused) return true;
    if (hits.size > maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    return false;
  };
  const refund = (key: string): void => {
    hits.get(key)?.pop();
  };
  return Object.assign(limited, { refund });
}

/**
 * The key an address is counted under. One home or phone line usually holds a whole IPv6 /64 and can
 * send each request from a new address in it, so IPv6 is counted by its /64. An IPv4-mapped address
 * (::ffff:192.0.2.1) is its IPv4. Anything else, such as "unknown", is its own key.
 */
export function clientKey(address: string): string {
  let ip: string;
  try {
    // The URL parser writes every form of an IPv6 address one way (hexadecimal, lowercase, "::" for
    // zeros) and throws on anything else in brackets. node:net would tie this folder to Node.
    ip = new URL(`http://[${address.replace(/%.*/, '')}]`).hostname.slice(1, -1);
  } catch {
    return address;
  }
  const v4 = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip)?.slice(1).map((g) => Number.parseInt(g, 16));
  if (v4) return v4.map((g) => `${g >> 8}.${g & 255}`).join('.');
  const [head = [], tail = []] = ip.split('::').map((part) => (part ? part.split(':') : []));
  return `${[...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail].slice(0, 4).join(':')}::/64`;
}
