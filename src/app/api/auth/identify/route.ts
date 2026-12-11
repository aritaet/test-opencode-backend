import { NextResponse } from 'next/server';
import { normalizePhoneNumber, maskPhone } from '@/lib/phone';
import { rateLimit } from '@/lib/rate-limit';
import { getDb, recordAuthEvent } from '@/lib/db';
import { config } from '@/lib/config';
import { jsonError, jsonOk, parseJsonBody, getClientIp, getUserAgent, isAllowedOrigin } from '@/lib/http';

const WINDOW_MS = 600_000; // 10 minutes (spec: identify is IP-limited 30 / phone-limited 10 per window)

/**
 * POST /api/auth/identify
 * Reports whether a phone number has an account and whether a password is set,
 * so the client can route to password-login vs OTP. Never echoes the raw phone.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');
  if (!config.databaseUrl) return jsonError(503, 'SERVICE_UNAVAILABLE', 'Database is not configured.');

  const body = await parseJsonBody<{ phone?: unknown }>(request);
  const phone = typeof body?.phone === 'string' ? normalizePhoneNumber(body.phone) : null;
  if (!phone) return jsonError(400, 'INVALID_PHONE', 'Invalid phone number.');

  const ip = getClientIp(request);
  if (ip) {
    const limited = await rateLimit(`identify:rl:ip:${ip}`, config.identifyIpLimit, WINDOW_MS);
    if (!limited.allowed) return jsonError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.', limited.resetInSeconds);
  }
  const phoneLimited = await rateLimit(`identify:rl:phone:${phone}`, config.identifyPhoneLimit, WINDOW_MS);
  if (!phoneLimited.allowed) {
    return jsonError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.', phoneLimited.resetInSeconds);
  }

  const db = getDb();
  const user = await db.user.findUnique({ where: { phoneNumber: phone }, select: { id: true, passwordHash: true } });

  recordAuthEvent({ userId: user?.id ?? null, phoneMask: maskPhone(phone), type: 'USER_IDENTIFIED', ip, userAgent: getUserAgent(request) });

  return jsonOk({ exists: !!user, hasPassword: !!(user?.passwordHash), phoneMasked: maskPhone(phone) });
}