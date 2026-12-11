import { getRedis } from './redis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets (for Retry-After). */
  resetInSeconds: number;
}

/**
 * Fixed-window rate limiter, atomic via Lua: INCR + PEXPIRE-if-new.
 * Returns remaining quota and time until window reset.
 */
const INCR_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return {current, tonumber(ARGV[2]), ttl}
`;

export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const res = (await getRedis().eval(
    INCR_WINDOW_LUA,
    1,
    key,
    String(windowMs),
    String(limit),
  )) as [number, number, number];
  const [used, max, ttl] = res;
  const resetInSeconds = Math.max(1, Math.ceil((ttl > 0 ? ttl : windowMs) / 1000));
  return {
    allowed: used <= max,
    remaining: Math.max(0, max - used),
    resetInSeconds,
  };
}

/** Read-only peek at a counter (used to compute Retry-After on lockout without consuming it). */
export async function getCountAndTtl(key: string): Promise<{ count: number; ttlSeconds: number }> {
  const [countRaw, ttl] = await getRedis()
    .multi([['GET', key], ['PTTL', key]])
    .exec() as [unknown, unknown][];
  const count = Number(countRaw?.[1] ?? 0);
  const pttl = Number(ttl?.[1] ?? -1);
  return { count, ttlSeconds: pttl > 0 ? Math.ceil(pttl / 1000) : 0 };
}