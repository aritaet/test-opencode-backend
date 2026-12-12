import crypto from 'node:crypto';
import { getRedis } from '../lib/redis';
import { config } from '../lib/config';

export interface SessionData {
  userId: number; // Prisma User.id (Int); stored as a string in Redis, parsed back here
  createdAt: number; // epoch ms — anchor for the 90-day absolute cap
  ip?: string | null;
  ua?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

function userSessionsKey(userId: string | number): string {
  return `user:sessions:${userId}`;
}

const REFRESH_LUA = `
-- Re-check absolute expiry, then slide the TTL. Atomic read-modify-write.
local created = redis.call('HGET', KEYS[1], 'createdAt')
if not created then return nil end
if tonumber(created) + (tonumber(ARGV[1]) * 86400000) < tonumber(ARGV[2]) then
  redis.call('DEL', KEYS[1])
  return nil
end
redis.call('HSET', KEYS[1], 'lastSeen', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return redis.call('HGETALL', KEYS[1])
`;

/** Generate a 256-bit session id. */
export function generateSessionId(): string {
  return crypto.randomBytes(32).toString('base64url'); // 43 chars ≈ 256 bits of entropy
}

/** Store a new session + index it under the user; returns the raw session data written. */
export async function createSession(userId: number, meta?: { ip?: string | null; ua?: string | null }): Promise<{ sessionId: string; data: SessionData }> {
  const sessionId = generateSessionId();
  const data: SessionData = { userId, createdAt: Date.now(), ip: meta?.ip ?? null, ua: meta?.ua ?? null };

  const pipeline = getRedis().multi();
  const fields: Record<string, string> = {
    userId: String(data.userId), // Redis stores strings; parsed back in loadAndRefreshSession
    createdAt: String(data.createdAt),
    ip: data.ip ?? '',
    ua: data.ua ?? '',
    lastSeen: String(Date.now()),
  };
  for (const [k, v] of Object.entries(fields)) pipeline.hset(sessionKey(sessionId), k, v);
  pipeline.expire(sessionKey(sessionId), config.sessionSlidingDays * 86400);
  pipeline.sadd(userSessionsKey(userId), sessionId);
  const results = await pipeline.exec();
  if (results?.some(([err]) => err)) throw new Error('Failed to create session');

  return { sessionId, data };
}

/** Load a session with sliding refresh + absolute cap enforcement. Null → invalid/expired. */
export async function loadAndRefreshSession(sessionId: string): Promise<SessionData | null> {
  const res = await getRedis().eval(
    REFRESH_LUA,
    1,
    sessionKey(sessionId),
    String(config.sessionMaxDays), // absolute max days
    String(Date.now()),            // now (ms)
    String(config.sessionSlidingDays * 86400), // sliding TTL seconds
  );
  if (!res || !Array.isArray(res)) return null;

  const pairs = res as string[];
  const map: Record<string, string> = {};
  for (let i = 0; i < pairs.length; i += 2) map[pairs[i]] = pairs[i + 1];

  if (!map.userId || !map.createdAt) return null;
  return {
    userId: Number(map.userId), // string in Redis → Int (matches Prisma User.id)
    createdAt: Number(map.createdAt),
    ip: map.ip || null,
    ua: map.ua || null,
  };
}

/** Destroy a session and remove it from the user index. */
export async function destroySession(sessionId: string): Promise<void> {
  const redis = getRedis();
  const userIds = await redis.hget(sessionKey(sessionId), 'userId');
  await redis.del(sessionKey(sessionId));
  if (userIds) await redis.srem(userSessionsKey(userIds), sessionId);
}

/**
 * Invalidate all of a user's sessions except the given one (password-reset security requirement).
 * Keeps `exceptSessionId` alive; destroys the rest.
 */
export async function invalidateUserSessionsExcept(userId: number, exceptSessionId: string): Promise<number> {
  const redis = getRedis();
  const ids = await redis.smembers(userSessionsKey(userId));
  let destroyed = 0;
  for (const id of ids) {
    if (id === exceptSessionId) continue;
    await redis.del(sessionKey(`session:${id}`));
    destroyed++;
  }
  // Index now holds only the current session (best-effort cleanup).
  await redis.srem(userSessionsKey(userId), ...ids.filter((i) => i !== exceptSessionId));
  return destroyed;
}

/* ---- One-time password-reset permission flag (bound to a session, single use) ---- */

function resetFlagKey(sessionId: string): string {
  return `auth:reset:${sessionId}`;
}

/** Grant a short-lived single-use "may reset password" permission to this session. */
export async function grantResetPermission(sessionId: string): Promise<void> {
  await getRedis().set(resetFlagKey(sessionId), '1', 'EX', config.resetFlagTtlSeconds);
}

const GET_DEL_LUA = `
local v = redis.call('GET', KEYS[1])
if v then redis.call('DEL', KEYS[1]); return 1 end
return 0
`;

/** Consume the flag atomically (Lua GET+DEL). True only if it existed and is now deleted. */
export async function consumeResetPermission(sessionId: string): Promise<boolean> {
  const res = await getRedis().eval(GET_DEL_LUA, 1, resetFlagKey(sessionId));
  return res === 1;
}

/* ---- Cookie helpers used by route handlers ---- */

export function sessionCookieOptions() {
  return {
    name: config.sessionCookieName,
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax' as const,
    path: '/' as const,
  };
}