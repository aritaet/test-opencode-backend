import { NextResponse } from 'next/server';
import { normalizePhoneNumber, maskPhone } from '@/lib/phone';
import { verifyPassword, PASSWORD_MAX_LENGTH } from '@/services/password.service';
import { createSession, invalidateUserSessionsExcept } from '@/services/session.service';
import { rateLimit, getCountAndTtl } from '@/lib/rate-limit';
import { setSessionCookie } from '@/lib/cookies';
import { getRedis } from '@/lib/redis';
import { getDb, recordAuthEvent } from '@/lib/db';
import { config } from '@/lib/config';
import { jsonError, parseJsonBody, getClientIp, getUserAgent, isAllowedOrigin } from '@/lib/http';

/**
 * POST /api/auth/password/login
 * Phone + password login (Argon2id, timing-equalized with a dummy hash for unknown users).
 * Locks the phone number after N consecutive failures within a window; all other sessions
 * are invalidated on success (session rotation).
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');

  const body = await parseJsonBody<{ phone?: unknown; password?: unknown }>(request);
  const phone = typeof body?.phone === 'string' ? normalizePhoneNumber(body.phone) : null;
  if (!phone) return jsonError(400, 'INVALID_PHONE', 'Invalid phone number.');

  const password = typeof body?.password === 'string' && body.password.length > 0 && body.password.length <= PASSWORD_MAX_LENGTH
    ? body.password
    : null;
  // Invalid shape → same generic error as wrong credentials (no format oracle).
  if (password === null) return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid phone number or password.');

  const ip = getClientIp(request);
  const ua = getUserAgent(request);

  // Per-IP attempt ceiling.
  if (ip) {
    const limited = await rateLimit(`login:rl:ip:${ip}`, config.loginIpLimit15Min, config.loginFailWindowSeconds * 1000);
    if (!limited.allowed) return jsonError(429, 'RATE_LIMITED', 'Too many attempts. Please try again later.', limited.resetInSeconds);
  }

  // Pre-check the per-phone lockout without consuming the failure counter (read-only peek).
  const failKey = `login:fail:${phone}`;
  const { count, ttlSeconds } = await getCountAndTtl(failKey);
  if (count >= config.loginFailThreshold) {
    return jsonError(429, 'LOCKED_OUT', 'Too many failed attempts. Please try again later.', ttlSeconds);
  }

  const db = getDb();
  const user = await db.user.findUnique({ where: { phoneNumber: phone }, select: { id: true, passwordHash: true } });

  // Timing equalization: always run Argon2 verify — a dummy hash is used when there is no account/password.
  const ok = await verifyPassword(password, user?.passwordHash ?? null);

  if (!ok || !user) {
    await rateLimit(failKey, config.loginFailThreshold + 1, config.loginFailWindowSeconds * 1000); // consume the attempt slot (TTL fixed on first failure)
    recordAuthEvent({ userId: user?.id ?? null, phoneMask: maskPhone(phone), type: 'LOGIN_FAILURE', ip, userAgent: ua });
    return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid phone number or password.');
  }

  // Success → clear the failure streak, create a fresh session and rotate (kill all others).
  await getRedis().del(failKey);
  const session = await createSession(user.id, { ip, ua });
  const otherSessionsDestroyed = await invalidateUserSessionsExcept(user.id, session.sessionId);

  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  recordAuthEvent({ userId: user.id, phoneMask: maskPhone(phone), type: 'LOGIN_SUCCESS', ip, userAgent: ua });

  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, session.sessionId);
  void otherSessionsDestroyed; // audit-worthy but not echoed to the client
  return res;
}